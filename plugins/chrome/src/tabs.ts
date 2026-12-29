import type { Dialog, Download, FileChooser, Frame, Page, Request } from 'playwright-core'
import { unwrapBrowserHandle, type ProfileBrowser } from './browser/profileBrowser.js'
import { untilAbort } from './browser/waitForBrowser.js'
import { settledWithin } from './settled.js'
export class TabError extends Error {}
const RING_SIZE = 200
const CHOOSER_RESTORE_MS = 1000
/** Chrome lets a page do what needs a press for 5 seconds after one, and listening is one too. */
const CATCHING_MS = 5000 + 1000
/** Whether a person presses in this document while dialogs are caught. */
const personPresses = (frame: Frame): Promise<boolean> =>
  frame
    .evaluate(
      (ms) =>
        new Promise<boolean>((done) => {
          const heard = new AbortController()
          const end = (pressed: boolean) => {
            heard.abort()
            done(pressed)
          }
          for (const kind of ['pointerdown', 'keydown'])
            addEventListener(kind, (event) => event.isTrusted && end(true), {
              capture: true,
              signal: heard.signal,
            })
          setTimeout(() => end(false), ms)
        }),
      // Never ends before the catching does.
      CATCHING_MS + 1000,
    )
    .catch(() => false)
interface Ring<T> {
  push(entry: Omit<T, 'seq'>): T
  since(since?: number): T[]
  readonly lastSeq: number
}
function createRing<
  T extends {
    seq: number
  },
>(size = RING_SIZE): Ring<T> {
  const items: T[] = []
  let seq = 0
  return {
    push(entry) {
      const full = { ...entry, seq: ++seq } as T
      items.push(full)
      if (items.length > size) items.shift()
      return full
    },
    since: (since = 0) => items.filter((i) => i.seq > since),
    get lastSeq() {
      return seq
    },
  }
}
interface ConsoleLine {
  seq: number
  type: string
  text: string
}
interface NetworkEntry {
  seq: number
  method: string
  url: string
  status: number | null
  type: string
}
export interface DialogPlan {
  accept: boolean
  promptText?: string
}
export interface TabState {
  id: string
  profile: string
  generation: number
  page: Page
  title?: string
  navigationRevision: number
  titlePublication: number
  refs: Set<string> | null
  console: Ring<ConsoleLine>
  network: Ring<NetworkEntry>
  dialogPlan: DialogPlan | null
  pendingDialog: Dialog | null
  fileChooser: {
    accept?: (chooser: FileChooser) => void
    letGo?: () => void
    /**
     * An action is preparing to catch dialogs; the one before it must not switch that off. `over`:
     * its time has run out meanwhile.
     */
    preparing?: 'yes' | 'over'
  }
  notes: string[]
  /** An address this tab was going to that Chrome refused for one of its extensions. */
  refusedUrl?: string
  closed: boolean
  pendingDownloads: Array<{
    download: Download
    at: number
  }>
}
export async function answerDialog(
  tab: TabState,
  plan: DialogPlan,
): Promise<'open' | 'closed' | 'next'> {
  const pending = tab.pendingDialog
  if (pending) {
    let answered: 'open' | 'closed' = 'open'
    try {
      await (plan.accept ? pending.accept(plan.promptText) : pending.dismiss())
    } catch (error) {
      // Playwright is not told when a person closes a dialog in the window; it only refuses the
      // answer, Chrome's words first and its own on every later try.
      if (!/No dialog is showing|already handled/.test(String(error))) throw error
      answered = 'closed'
    }
    if (tab.pendingDialog === pending) tab.pendingDialog = null
    return answered
  }
  tab.dialogPlan = plan
  return 'next'
}
export const MAX_PENDING_DOWNLOADS = 5
export const PENDING_DOWNLOAD_MS = 60000
const MAX_TOMBSTONES = 2000
export function bareUrl(raw: string): string {
  try {
    const u = new URL(raw)
    if (u.protocol === 'data:' || u.protocol === 'blob:' || u.protocol === 'javascript:')
      return `${u.protocol}…`
    return `${u.protocol}//${u.host}${u.pathname}`
  } catch {
    return raw.split(/[?#]/)[0].slice(0, 300)
  }
}
export interface TabRegistryOptions {
  start?: number
}
// Playwright 1.62 sends the first/last listener subscription without waiting for Chrome.
// The same channel operation is awaitable and idempotent for this page dispatcher.
type FileChooserSubscription = {
  _channel: {
    updateSubscription(params: { event: 'fileChooser'; enabled: boolean }): Promise<void>
  }
}
export class TabRegistry {
  private next: number
  private readonly tabs = new Map<string, TabState>()
  private readonly byPage = new WeakMap<Page, TabState>()
  private readonly gone = new Map<string, string>()
  constructor(opts: TabRegistryOptions = {}) {
    this.next = opts.start ?? 1 + Math.floor(Math.random() * 9000)
  }
  private readonly privateDownloads = new Map<string, (download: Download) => Promise<boolean>>()
  private readonly watched = new Set<string>()
  watch(profile: string, browser: ProfileBrowser): void {
    if (this.watched.has(profile)) return
    this.watched.add(profile)

    this.privateDownloads.set(
      profile,
      (download) => browser.downloadIsPrivate?.(profile, download) ?? Promise.resolve(true),
    )
    browser.onPage(profile, (page) => {
      const generation = browser.state(profile)?.generation
      if (generation !== undefined) this.add(profile, generation, page)
    })
  }
  add(profile: string, generation: number, page: Page, id?: string): TabState {
    const known = this.byPage.get(page)
    if (known && (id === undefined || known.id === id)) return known
    if (known && id !== undefined) {
      this.tabs.delete(known.id)
      this.gone.delete(id)
      known.id = id
      known.generation = generation
      known.refs = null
      this.tabs.set(id, known)
      return known
    }
    if (id !== undefined) this.gone.delete(id)
    const tab: TabState = {
      id: id ?? `t${this.next++}`,
      profile,
      generation,
      page,
      navigationRevision: 0,
      titlePublication: 0,
      refs: null,
      console: createRing<ConsoleLine>(),
      network: createRing<NetworkEntry>(),
      dialogPlan: null,
      pendingDialog: null,
      fileChooser: {},
      notes: [],
      closed: false,
      pendingDownloads: [],
    }
    this.tabs.set(tab.id, tab)
    this.byPage.set(page, tab)
    this.listen(tab)
    return tab
  }
  tabOf(page: Page): TabState | undefined {
    return this.byPage.get(page)
  }
  resolve(id: string, generationOf: (profile: string) => number | null): TabState {
    const tab = this.tabs.get(id)
    if (!tab)
      throw new TabError(
        this.gone.get(id) ??
          `tab ${safeId(id)} is unknown (the id is wrong, or the server was restarted) — call open_tab again`,
      )
    if (tab.closed || tab.page.isClosed()) {
      this.bury(tab, `tab ${tab.id} no longer exists (the page was closed) — call open_tab again`)
      throw new TabError(this.gone.get(tab.id)!)
    }
    if (generationOf(tab.profile) !== tab.generation) {
      this.bury(
        tab,
        `tab ${tab.id} no longer exists (profile "${tab.profile}" was restarted) — call open_tab again`,
      )
      throw new TabError(this.gone.get(tab.id)!)
    }
    return tab
  }
  list(generationOf: (profile: string) => number | null, profile?: string): TabState[] {
    const out: TabState[] = []
    for (const tab of [...this.tabs.values()]) {
      if (profile !== undefined && tab.profile !== profile) continue
      try {
        out.push(this.resolve(tab.id, generationOf))
      } catch {
        /* Continue without this optional result. */
      }
    }
    return out
  }
  async watchFileChooser(id: string, ref: string | undefined, signal: AbortSignal) {
    const tab = this.tabs.get(id)!
    const page = unwrapBrowserHandle(tab.page)
    const context = page.context()
    const detach = (session: Awaited<ReturnType<typeof context.newCDPSession>>) => {
      void session.detach().catch(() => undefined)
    }
    const session = context.newCDPSession
      ? await untilAbort(context.newCDPSession(page), signal, detach)
      : undefined
    const channel = session ? (page as unknown as FileChooserSubscription)._channel : undefined
    const intercept = (enabled: boolean) =>
      channel?.updateSubscription({ event: 'fileChooser', enabled })
    const target = ref ? `ref ${ref}` : "the upload control's ref"
    const note = `Nothing was chosen. No system dialog was shown. Use upload_file with ${target} and the file paths.`
    let reported = false
    const tell = () => {
      if (!reported) tab.notes.push(note)
      reported = true
    }
    // After the action, and once a person has pressed: Chrome is shown its own dialogs again.
    let later: NodeJS.Timeout | undefined
    let theirs: Promise<unknown> | undefined
    const report = (event: { backendNodeId?: number }) => {
      if (!later) reported ||= !tab.fileChooser.accept
      // showOpenFilePicker names no input, so receive never hears of it.
      else if (event.backendNodeId === undefined && !theirs) tell()
    }
    const receive = (chooser: FileChooser) => {
      const accept = tab.fileChooser.accept
      const element = chooser.element()
      const drop = () => void element.dispose().catch(() => undefined)
      if (accept) {
        tab.fileChooser.accept = undefined
        accept(chooser)
      } else if (theirs) {
        // Caught in the moment of letting go, as after Enter: press again for the person.
        void theirs
          .then(() => element.evaluate((input) => (input as HTMLElement).click()))
          .catch(() => undefined)
          .finally(drop)
      } else {
        if (later) tell()
        reported = true
        drop()
      }
    }
    const listen = (frame: Frame) =>
      void personPresses(frame).then((pressed) => {
        // While the agent's next action begins, that action catches dialogs itself.
        if (pressed && tab.fileChooser.letGo === letGo && !tab.fileChooser.preparing)
          theirs ??= intercept(false)!.catch(() => undefined)
      })
    const letGo = () => {
      clearTimeout(later)
      if (tab.fileChooser.letGo === letGo) tab.fileChooser.letGo = undefined
      page.off('filechooser', receive)
      page.off('framenavigated', listen)
      if (session) {
        session.off('Page.fileChooserOpened', report)
        detach(session)
      }
    }
    const end = async () => {
      // Await Chrome's transition before off() queues its duplicate unsubscribe.
      if (channel && !page.isClosed()) await settledWithin(intercept(false)!, CHOOSER_RESTORE_MS)
      letGo()
    }
    // The page can still ask for a file for as long as Chrome counts the agent's own press.
    const stop = () => {
      if (!channel) letGo()
      else {
        page.on('framenavigated', listen)
        page.frames().forEach(listen)
        later = setTimeout(() => {
          if (tab.fileChooser.preparing) tab.fileChooser.preparing = 'over'
          else void end()
        }, CATCHING_MS).unref()
      }
      return reported ? [note] : []
    }
    const previous = tab.fileChooser.letGo
    try {
      // Chrome's event arrives before Playwright fetches the element for FileChooser.
      // Use it to report an unfilled chooser in the originating action's reply.
      if (session) {
        session.on('Page.fileChooserOpened', report)
        await untilAbort(
          session.send('Page.enable', { enableFileChooserOpenedEvent: true }),
          signal,
        )
      }
      signal.throwIfAborted()
      tab.fileChooser.preparing = 'yes'
      const enabling = intercept(true)
      page.on('filechooser', receive)
      if (enabling) await untilAbort(enabling, signal)
      previous?.()
      tab.fileChooser.letGo = letGo
    } catch (error) {
      // The action before this one may still be catching; it ends that itself, unless it's over.
      if (previous && tab.fileChooser.letGo === previous && tab.fileChooser.preparing !== 'over')
        letGo()
      else {
        previous?.()
        await end()
      }
      throw error
    } finally {
      tab.fileChooser.preparing = undefined
    }
    return stop
  }
  private bury(tab: TabState, reason: string): void {
    this.tabs.delete(tab.id)
    this.gone.set(tab.id, reason)
    if (this.gone.size > MAX_TOMBSTONES) this.gone.delete(this.gone.keys().next().value as string)
  }
  private listen(tab: TabState): void {
    const { page } = tab
    page.on('close', () => {
      tab.closed = true
    })
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) {
        tab.refs = null
        tab.navigationRevision++
      }
    })
    page.on('download', (download) => {
      const beganAt = Date.now()
      const accept = () => {
        if (tab.closed || Date.now() - beganAt > PENDING_DOWNLOAD_MS) return
        tab.pendingDownloads.push({ download, at: beganAt })
        // Bound metadata only. Router retention, not queue eviction, owns the file.
        while (tab.pendingDownloads.length > MAX_PENDING_DOWNLOADS) tab.pendingDownloads.shift()
      }
      // Correlate the GUID artifact with Browser.downloadWillBegin, never the policy
      // at this later Page event. Public/unknown items are neither queued nor deleted.
      const classify = this.privateDownloads.get(tab.profile)
      if (!classify) accept()
      else
        void classify(download)
          .then((owned) => {
            if (owned) accept()
          })
          .catch(() => undefined)
    })
    page.on('console', (msg) => {
      tab.console.push({ type: msg.type(), text: msg.text().slice(0, 500) })
    })
    // A request names Chrome's own frame, not the guarded one; a new tab's first can come before either.
    const isMain = (req: Request) => {
      try {
        return req.frame() === unwrapBrowserHandle(page).mainFrame()
      } catch {
        return true
      }
    }
    const entries = new WeakMap<object, NetworkEntry>()
    page.on('request', (req) => {
      entries.set(
        req,
        tab.network.push({
          method: req.method(),
          url: bareUrl(req.url()),
          status: null,
          type: req.resourceType(),
        }),
      )
    })
    page.on('response', (res) => {
      const e = entries.get(res.request())
      if (e) e.status = res.status()
    })
    page.on('requestfailed', (req) => {
      const e = entries.get(req)
      if (e) e.status = 0
      if (
        req.failure()?.errorText === 'net::ERR_BLOCKED_BY_CLIENT' &&
        req.isNavigationRequest() &&
        isMain(req)
      )
        tab.refusedUrl = req.url()
    })
    page.on('dialog', (dialog) => {
      tab.pendingDialog = dialog
      const plan = tab.dialogPlan
      if (plan) {
        tab.dialogPlan = null
        void (plan.accept ? dialog.accept(plan.promptText) : dialog.dismiss())
          .then(() => {
            if (tab.pendingDialog === dialog) tab.pendingDialog = null
          })
          .catch(() => undefined)
        return
      }
    })
  }
}
const safeId = (id: string): string => id.replace(/[^\w-]/g, '').slice(0, 20)
