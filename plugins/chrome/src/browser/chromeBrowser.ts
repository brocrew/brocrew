import { ChromiumWindows } from '../shared/browser/chromiumWindows.js'
import { BrocrewHelper, offInLastSession } from './brocrewHelper.js'
import type { BlockGap } from '../blockedSites.js'
import type { HelperSwitch, SharedCloseTarget, SharedLeaseHandle } from '../profiles/sharedTypes.js'
import { privateFolder } from '../privatePaths.js'
import { assertOwnProfileDir } from '../shared/browser/launchGuard.js'
import fs from 'node:fs'
import path from 'node:path'
import type { BrowserContext, CDPSession, Page, Download } from 'playwright-core'
import { launchPersistentChromium } from '../shared/browser/browser-launch.js'
import type { ChromiumLaunchOptions } from '../shared/browser/browser-launch.js'
import {
  createKeyedSerializer,
  createTransitionBarrier,
  OperationBlockedError,
} from '../shared/browser/browser-lease.js'
import type { KeyedSerializer, TransitionBarrier } from '../shared/browser/browser-lease.js'
import { OWN_SIGNALS, browserChoice, launchTarget } from '../shared/browser/launchConfig.js'
import type { BrowserChoice } from '../shared/browser/launchConfig.js'
import { allPagesClosed, isBlank } from '../shared/browser/pagesClosed.js'
import type { Logger } from '../logger.js'
import { silentLogger } from '../logger.js'
import { settledWithin } from '../settled.js'
import { launchArgs } from './launchArgs.js'
import { PrivateDownloadFiles } from './privateDownloadFiles.js'
import { DownloadRouter, frameIdsOf, type FrameTree } from './downloadRouter.js'
import {
  BROWSER_MISSING,
  BrowserNotFoundError,
  ProfileInUseError,
  fenceBrowserHandles,
  unwrapBrowserHandle,
} from './profileBrowser.js'
import type { ProfileBrowser } from './profileBrowser.js'
import { endBrowsersOf } from './processes.js'
import { lockHeldByLiveChrome, waitForProfileUnlock } from './chromeLock.js'
import {
  beginForeignChromeClose,
  closeChromiumGracefully,
  settleManagedChromeClose,
  startChromeClose,
} from './chromeClose.js'
import type { ClosingBrowser } from './chromeClose.js'
import type { requestMacProfileQuit } from './macProfileQuit.js'
import { endOf, untilAbort } from './waitForBrowser.js'
// A native lock can belong to another Chrome whose exit we do not control. Allow a brief
// handoff before reporting it busy. The managed close of our own context is awaited separately.
const LOCK_WAIT_MS = 5000
const CLOSE_MS = 10000
const EXIT_GRACE_MS = 1500
const KILL_GRACE_MS = 3000
const WAIT_POLL_MS = 1500
export interface ChromeBrowserOptions {
  dirOf: (profile: string) => string
  /** Synchronous admission; release must retain its token while Chrome termination is uncertain. */
  acquireLease?: (profile: string) => SharedLeaseHandle
  foreignCloseTarget?: (profile: string) => SharedCloseTarget | undefined
  requestForeignQuit?: typeof requestMacProfileQuit
  /** A fresh stable profile target identity; replacement invalidates old work. */
  authorization?: (profile: string) => string
  helperDir?: (profile: string) => string
  profileExists?: (profile: string) => boolean
  logger?: Logger
  extensionsFor?: (profile: string) => boolean
  syncFor?: (profile: string) => boolean
  homedir?: () => string
  downloadsRoot?: string
  extraArgs?: readonly string[]
  /** The shipped BroCrew helper folder; without it no profile gets the helper. */
  helperSource?: string
  /** The person's switch for the helper in this profile, and where it is kept. */
  helperFor?: (profile: string) => HelperSwitch
  rememberHelper?: (profile: string, helper: HelperSwitch) => void
  /** The profile's current name as the person knows it, for the helper's menu. */
  nameOf?: (profile: string) => string | undefined
  /** The sites the person blocked in every profile. */
  blockedSites?: () => readonly string[]
  noSandbox?: boolean
  noTestType?: boolean
  browser?: BrowserChoice
  launchContext?: (opts: ChromiumLaunchOptions) => Promise<BrowserContext>
  lockHeld?: (dir: string, signal?: AbortSignal) => Promise<boolean>
  lockWaitMs?: number
  closeMs?: number
  exitGraceMs?: number
  killChrome?: (dir: string, signal?: AbortSignal) => Promise<void>
  pollMs?: number
}
interface Entry {
  name: string
  barrier: TransitionBarrier
  ctx: BrowserContext | null
  closing?: ClosingBrowser
  closeQueued?: boolean
  foreignCloseFailed?: boolean
  extensions: boolean
  sync: boolean
  generation: number
  initial: Page[]
  windows: ChromiumWindows | null
  windowContext: BrowserContext | null
  helper: BrocrewHelper | null
  waiters: number
  life: Promise<unknown>
  lifePending: number
  removing: boolean
  pageListeners: Set<(page: Page) => void>
  closedListeners: Set<(generation: number) => void>
  endedHooks: Array<() => void>
  lease: SharedLeaseHandle | null
  authorization: string | undefined
  agentCalls: number
  downloads: {
    dir: string
    files: PrivateDownloadFiles
    session: CDPSession
    gone: AbortSignal
    captures: number
    privateMode: boolean
    chain: Promise<void>
    pending: number[]
    router: DownloadRouter
  } | null
}
export class ChromeBrowser implements ProfileBrowser {
  private readonly entries = new Map<string, Entry>()
  private readonly serializer: KeyedSerializer = createKeyedSerializer()
  private readonly logger: Logger
  private readonly launchContext: (opts: ChromiumLaunchOptions) => Promise<BrowserContext>
  private readonly lockHeld: NonNullable<ChromeBrowserOptions['lockHeld']>
  private readonly lockWaitMs: number
  private readonly closeMs: number
  private readonly exitGraceMs: number
  private readonly pollMs: number
  private readonly killChrome: NonNullable<ChromeBrowserOptions['killChrome']>
  private generations = 0
  private readonly shutdown = new AbortController()
  private readonly choice: BrowserChoice
  constructor(private readonly opts: ChromeBrowserOptions) {
    this.logger = opts.logger ?? silentLogger
    this.choice = opts.browser ?? browserChoice()
    this.launchContext = opts.launchContext ?? launchPersistentChromium
    this.lockHeld = opts.lockHeld ?? ((dir, signal) => lockHeldByLiveChrome(dir, { signal }))
    this.lockWaitMs = opts.lockWaitMs ?? LOCK_WAIT_MS
    this.closeMs = opts.closeMs ?? CLOSE_MS
    this.exitGraceMs = opts.exitGraceMs ?? EXIT_GRACE_MS
    this.pollMs = opts.pollMs ?? WAIT_POLL_MS
    this.killChrome =
      opts.killChrome ?? ((dir, signal) => endBrowsersOf(dir, KILL_GRACE_MS, { signal }))
  }
  private entry(profile: string): Entry {
    let e = this.entries.get(profile)
    if (!e) {
      e = {
        name: profile,
        barrier: createTransitionBarrier(),
        ctx: null,
        extensions: false,
        sync: false,
        generation: 0,
        initial: [],
        windows: null,
        windowContext: null,
        helper: null,
        waiters: 0,
        life: Promise.resolve(),
        lifePending: 0,
        removing: false,
        pageListeners: new Set(),
        closedListeners: new Set(),
        agentCalls: 0,
        downloads: null,
        endedHooks: [],
        lease: null,
        authorization: undefined,
      }
      this.entries.set(profile, e)
    }
    return e
  }
  private lifecycle<T>(e: Entry, fn: () => Promise<T>): Promise<T> {
    if (e.removing) return Promise.reject(new ProfileInUseError())
    e.lifePending++
    const run = e.life.then(fn, fn)
    const settled = run.finally(() => {
      e.lifePending--
    })
    e.life = settled.then(
      () => undefined,
      () => undefined,
    )
    return settled
  }
  dir(profile: string): string {
    return this.opts.dirOf(profile)
  }
  state(profile: string): ReturnType<ProfileBrowser['state']> {
    const e = this.entries.get(profile)
    if (!e?.ctx) return null
    return {
      generation: e.generation,
      ...(e.helper ? { helper: e.helper.state } : {}),
      ...(process.platform === 'darwin' ? { windowOpen: e.ctx.pages().length > 0 } : {}),
    }
  }
  async ensure(
    profile: string,
    signal?: AbortSignal,
  ): Promise<{
    generation: number
  }> {
    if (this.shutdown.signal.aborted) throw new Error('the server is shutting down')
    if (this.opts.profileExists?.(profile) === false) throw new Error('profile does not exist')
    if (this.entries.get(profile)?.removing) throw new ProfileInUseError()
    const authorization = this.opts.authorization?.(profile)
    const check = () => {
      signal?.throwIfAborted()
      if (this.opts.profileExists?.(profile) === false) throw new Error('profile does not exist')
      if (this.shutdown.signal.aborted || this.opts.authorization?.(profile) !== authorization)
        throw new Error('profile authorization changed')
    }
    const dir = this.dir(profile)
    const e = this.entry(profile)
    return this.lifecycle(e, async () => {
      check()
      const extensions = this.opts.extensionsFor?.(profile) === true
      const sync = this.opts.syncFor?.(profile) === true
      if (
        e.ctx &&
        !e.closing &&
        e.extensions === extensions &&
        e.sync === sync &&
        e.authorization === authorization
      )
        return { generation: e.generation }
      if (e.ctx || e.closing) await e.barrier.transition(() => this.closeNow(e, signal))
      check()
      // Take admission before the first launch await, including lock inspection.
      this.releaseLease(e)
      if (e.lease) throw new ProfileInUseError()
      const lease = this.opts.acquireLease?.(profile) ?? null
      e.lease = lease
      try {
        await waitForProfileUnlock(() => this.lockHeld(dir, signal), this.lockWaitMs, signal)
        check()
        const generation = await this.launch(e, dir, extensions, sync, authorization, check, signal)
        check()
        return { generation }
      } catch (error) {
        if (e.ctx) await this.closeNow(e).catch(() => undefined)
        this.releaseLease(e, lease)
        throw error
      }
    })
  }
  private async launch(
    e: Entry,
    dir: string,
    extensions: boolean,
    sync: boolean,
    authorization: string | undefined,
    check: () => void,
    signal?: AbortSignal,
  ): Promise<number> {
    // A search for Chrome that is still running is waited for here, before this launch makes
    // anything. A cancelled request stops waiting at once; the search goes on for the next opening.
    const search = this.choice.find?.()
    let found: string | undefined
    if (search) {
      found = await (signal ? untilAbort(search, signal) : search)
      // The wait can outlast the permission to open: look again before this launch makes anything.
      check()
    }
    const stagingDir = this.privateDownloadStage(dir)
    const dropStage = () => new PrivateDownloadFiles(this.downloadRoot(dir)).removeEmpty(stagingDir)
    const helped = extensions && this.opts.helperSource !== undefined
    const helperSwitch = () => this.opts.helperFor?.(e.name) ?? 'on'
    // Chrome forgets the helper, and the person's switch, at any start; read it first. A Turn on
    // pressed since is newer than that record.
    if (
      this.opts.helperSource !== undefined &&
      helperSwitch() !== 'turning-on' &&
      offInLastSession(dir)
    )
      this.opts.rememberHelper?.(e.name, 'off')
    const background = process.platform !== 'darwin'
    const base: ChromiumLaunchOptions = {
      profileDir: dir,
      ...launchTarget(found ? { ...this.choice, executablePath: found } : this.choice),
      downloadsPath: stagingDir,
      ...(this.opts.noSandbox === true ? {} : { chromiumSandbox: true }),
      ignoreAllDefaultArgs: true,
      args: launchArgs({
        profileDir: dir,
        channel: this.choice.channel,
        // With a window at once, tabs of the last time would load before Chrome holds the list.
        background: background || !!this.opts.blockedSites?.().length,
        sync,
        extensions,
        noSandbox: this.opts.noSandbox === true,
        noTestType: this.opts.noTestType === true,
        extraArgs: [
          // A windowless Mac browser still needs its loaded profile for agent calls.
          ...(!background ? ['--disable-features=DestroyProfileOnBrowserClose'] : []),
          ...(this.opts.extraArgs ?? []),
        ],
      }),
      ...OWN_SIGNALS,
      viewport: null,
    }
    let ctx: BrowserContext
    try {
      check()
      assertOwnProfileDir(base)
      privateFolder(this.downloadRoot(dir), stagingDir)
      ctx = await this.launchContext(base)
    } catch (err) {
      if (BROWSER_MISSING.test(err instanceof Error ? err.message : '')) {
        this.logger.warn('browser launch failed: no browser found', {
          channel: this.choice.channel,
        })
        dropStage()
        throw new BrowserNotFoundError()
      }
      this.logger.warn('browser launch failed', {
        errorName: err instanceof Error ? err.name : 'unknown',
      })
      dropStage()
      throw err
    }
    let nativeDownloads: Entry['downloads']
    try {
      check()
      nativeDownloads = await this.nativeDownloads(
        ctx,
        stagingDir,
        dir,
        () => e.ctx === ctx,
        check,
        e,
      )
      check()
    } catch (error) {
      await this.closeNow(e, signal, ctx).catch(() => undefined)
      dropStage()
      throw error
    }
    const generation = ++this.generations
    e.ctx = ctx
    e.extensions = extensions
    e.sync = sync
    e.generation = generation
    e.authorization = authorization
    e.downloads = nativeDownloads
    // Visible profiles with extensions on get the helper; it places tabs without showing Chrome.
    e.helper =
      helped && this.opts.helperSource
        ? new BrocrewHelper({
            context: ctx,
            profileDir: dir,
            source: this.opts.helperSource,
            ...(this.opts.helperDir ? { helperDir: this.opts.helperDir(e.name) } : {}),
            allowed: () =>
              e.ctx === ctx &&
              !this.shutdown.signal.aborted &&
              this.authorized(e) &&
              this.opts.extensionsFor?.(e.name) === true,
            profileName: () => this.opts.nameOf?.(e.name),
            rememberedOff: () => helperSwitch() === 'off',
            remember: (off) => this.opts.rememberHelper?.(e.name, off ? 'off' : 'on'),
            logger: this.logger,
          })
        : null
    const windowContext = this.opts.authorization
      ? fenceBrowserHandles(
          ctx,
          () => {
            if (e.ctx !== ctx || !this.authorized(e))
              throw new Error('profile authorization changed')
          },
          // Page events need no profile check; method calls stay fully checked. A dialog plan an
          // agent set earlier may still answer a dialog after a profile change (accepted).
          () => {
            if (e.ctx !== ctx) throw new Error('browser replaced')
          },
        )
      : ctx
    e.windowContext = windowContext
    e.windows = new ChromiumWindows(windowContext, {
      onAdmit: (page) => {
        if (e.ctx !== ctx) return
        for (const cb of [...e.pageListeners]) cb(page)
      },
      ...(e.helper ? { placer: e.helper } : {}),
    })
    e.initial = windowContext.pages()
    ctx.on('close', () => this.ended(e, ctx, generation))
    ctx.browser()?.on('disconnected', () => this.ended(e, ctx, generation))
    // The optional worker can start after Chrome. Only explicit window placement waits for it.
    if (e.helper) void (helperSwitch() === 'turning-on' ? e.helper.turnOn() : e.helper.install())
    check()
    this.logger.info('browser launched', {
      generation,
      extensions,
      sync,
    })
    return generation
  }
  private authorized(e: Entry): boolean {
    try {
      return this.opts.authorization?.(e.name) === e.authorization
    } catch {
      return false
    }
  }
  private releaseLease(e: Entry, lease = e.lease, exit?: 'confirmed'): void {
    if (e.closing || !lease || e.lease !== lease) return
    try {
      if (lease.release(exit) !== false) e.lease = null
    } catch {
      this.logger.warn('browser lease retained: Chrome end is uncertain')
    }
  }
  private ended(e: Entry, ctx: BrowserContext, generation: number, exit?: 'confirmed'): void {
    if (e.ctx !== ctx) return
    const lease = e.lease
    if (!exit && lease?.releaseAfterExit && !e.closing && !this.shutdown.signal.aborted) {
      // The DevTools pipe can disconnect before Chrome exits and frees the profile.
      void lease
        .releaseAfterExit(this.shutdown.signal)
        .then((released) => {
          if (released && e.lease === lease) e.lease = null
        })
        .catch(() => this.logger.warn('browser lease could not be released after disconnect'))
    } else this.releaseLease(e, lease, exit)
    this.logger.info('browser ended', { generation })
    if (e.downloads) {
      const kept = e.downloads.router.sweep()
      const remaining = e.downloads.router.cleanupStage(kept)
      if (remaining.size > 0)
        this.logger.warn(
          'downloads of the user could not be placed and stay in the staging folder',
          { count: remaining.size, dir: e.downloads.dir },
        )
    }
    e.downloads = null
    e.ctx = null
    e.initial = []
    e.windows = null
    e.windowContext = null
    e.helper = null
    for (const hook of e.endedHooks.splice(0)) hook()
    for (const cb of [...e.closedListeners]) {
      try {
        cb(generation)
      } catch {
        /* Continue without this optional result. */
      }
    }
  }
  private downloadRoot(profileDir: string): string {
    const root = this.opts.downloadsRoot ?? path.join(profileDir, 'downloads')
    privateFolder(path.dirname(root), root, true)
    return root
  }
  private privateDownloadStage(profileDir: string): string {
    return fs.mkdtempSync(path.join(this.downloadRoot(profileDir), 'stage-'))
  }
  private async nativeDownloads(
    ctx: BrowserContext,
    dir: string,
    profileDir: string,
    isCurrent: () => boolean,
    check: () => void,
    e: Entry,
  ): Promise<NonNullable<Entry['downloads']>> {
    const gone = endOf(ctx)
    const session = await ctx.browser()!.newBrowserCDPSession()
    check()
    let ending: Promise<void> | undefined
    const end = (): Promise<void> =>
      (ending ??= isCurrent()
        ? this.closeNow(e)
        : settledWithin(ctx.close(), this.closeMs).then(() => undefined))
    const files = new PrivateDownloadFiles(this.downloadRoot(profileDir))
    const router: DownloadRouter = new DownloadRouter({
      dir,
      files,
      session,
      nativeDir: () => this.downloadRoot(profileDir),
      fallbackDirs: () => [this.downloadRoot(profileDir)],
      logger: this.logger,
      privateActive: () => e.agentCalls > 0 || downloads.privateMode || downloads.captures > 0,
      onPolicyFailure: end,
    })
    const downloads: NonNullable<Entry['downloads']> = {
      dir,
      files,
      session,
      gone,
      captures: 0,
      privateMode: true,
      chain: Promise.resolve(),
      pending: [],
      router,
    }
    await untilAbort(
      session.send('Browser.setDownloadBehavior', this.downloadBehavior(dir, e.agentCalls > 0, 0)),
      gone,
    )
    downloads.privateMode = e.agentCalls > 0
    return downloads
  }
  private downloadBehavior(dir: string, agent: boolean, captures: number) {
    const behavior: 'default' | 'allowAndName' = agent || captures > 0 ? 'allowAndName' : 'default'
    return {
      behavior,
      ...(behavior === 'default' ? {} : { downloadPath: dir }),
      eventsEnabled: true,
    }
  }
  private async applyDownloadBehavior(
    e: Entry,
    signal?: AbortSignal,
    releasing = false,
  ): Promise<void> {
    const d = e.downloads,
      ctx = e.ctx
    if (!d || !ctx) return
    const queued = Date.now()
    d.pending.push(queued)
    d.chain = d.chain
      .then(async () => {
        if (e.downloads !== d || e.ctx !== ctx) return
        if (!this.authorized(e)) throw new Error('profile authorization changed')
        const policy = this.downloadBehavior(d.dir, e.agentCalls > 0, d.captures)
        if (policy.behavior !== 'default') d.privateMode = true
        await untilAbort(d.session.send('Browser.setDownloadBehavior', policy), d.gone)
        // Keep late private events owned until Chrome acknowledges normal routing.
        d.privateMode = policy.behavior !== 'default'
      })
      .catch(async (error: unknown) => {
        // A Chrome that has closed needs no setting; the call goes on with the next one.
        if (d.gone.aborted) return
        if (e.ctx === ctx) await this.closeNow(e, signal)
        throw error
      })
      .finally(() => d.pending.splice(d.pending.indexOf(queued), 1))
    try {
      await (signal ? untilAbort(d.chain, signal) : d.chain)
    } catch (error) {
      if (!releasing || error !== signal?.reason) throw error
    }
  }
  downloadPolicyWait(profile: string): { queued: number; oldestMs?: number } {
    const pending = this.entries.get(profile)?.downloads?.pending ?? []
    return {
      queued: pending.length,
      oldestMs: pending.length ? Date.now() - pending[0]! : undefined,
    }
  }
  privateDownloadsActive(profile: string): boolean {
    const e = this.entries.get(profile)
    return (
      !!e &&
      (e.agentCalls > 0 || (e.downloads?.privateMode ?? false) || (e.downloads?.captures ?? 0) > 0)
    )
  }
  private readonly downloadOwnership = new WeakMap<
    Download,
    { downloads: NonNullable<Entry['downloads']>; result: Promise<boolean> }
  >()
  downloadIsPrivate(profile: string, handle: Download): Promise<boolean> {
    const download = unwrapBrowserHandle(handle)
    const d = this.entries.get(profile)?.downloads
    if (!d) return Promise.resolve(false)
    const existing = this.downloadOwnership.get(download)
    if (existing) return existing.downloads === d ? existing.result : Promise.resolve(false)
    const result = (async () => {
      try {
        // Playwright 1.61.0 serializes Artifact.absolutePath before Page.download.
        // Its Chromium Download artifact is downloadsPath/GUID, independent of
        // Chrome's native destination. Read only this pinned identity, not path()
        // (which waits for completion and would break in-flight wait recovery).
        const file = this.artifactPath(download)
        if (typeof file !== 'string' || path.dirname(file) !== d.dir) return false
        const owned = await d.router.origin(path.basename(file))
        return owned && this.entries.get(profile)?.downloads === d
      } catch {
        return false
      }
    })()
    this.downloadOwnership.set(download, { downloads: d, result })
    return result
  }
  downloadPlacedFile(profile: string, download: Download) {
    const d = this.entries.get(profile)?.downloads
    const file = this.artifactPath(download)
    if (d && file && path.dirname(file) === d.dir) return d.router.placedFile(path.basename(file))
  }
  downloadFileIsPrivate(profile: string, file: string): boolean {
    const d = this.entries.get(profile)?.downloads
    return !!d && path.dirname(file) === d.dir && d.files.file(file)
  }
  private artifactPath(download: Download): string | undefined {
    const raw = unwrapBrowserHandle(download)
    const artifact = Object.getOwnPropertyDescriptor(raw, '_artifact')?.value
    const initializer = artifact && Object.getOwnPropertyDescriptor(artifact, '_initializer')?.value
    const file = initializer && Object.getOwnPropertyDescriptor(initializer, 'absolutePath')?.value
    return typeof file === 'string' ? file : undefined
  }
  async deletePrivateDownload(profile: string, download: Download): Promise<void> {
    if (!(await this.downloadIsPrivate(profile, download))) return
    const file = this.artifactPath(download)
    if (!file || !this.downloadFileIsPrivate(profile, file)) return
    // Re-check and unlink locally in one synchronous turn. Do not hand a
    // checked pathname to a later asynchronous Playwright cleanup RPC.
    this.entries.get(profile)?.downloads?.files.remove(file)
  }
  async cancelPrivateDownload(profile: string, download: Download): Promise<void> {
    if (!(await this.downloadIsPrivate(profile, download))) return
    const file = this.artifactPath(download)
    if (
      !file ||
      (!this.downloadFileIsPrivate(profile, file) &&
        !this.downloadFileIsPrivate(profile, file + '.crdownload'))
    )
      return
    await unwrapBrowserHandle(download).cancel()
  }
  async agentCall<T>(
    profiles: readonly string[],
    fn: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const entries = [...new Set(profiles)].map((name) => this.entry(name))
    const applyAll = async (releasing = false) => {
      const results = await Promise.allSettled(
        entries.map((e) => this.applyDownloadBehavior(e, signal, releasing)),
      )
      const failed = results.find((result) => result.status === 'rejected')
      if (failed?.status === 'rejected') throw failed.reason
    }
    for (const e of entries) e.agentCalls++
    try {
      await applyAll()
      return await fn()
    } finally {
      for (const e of entries) e.agentCalls--
      await applyAll(true)
    }
  }
  async captureDownloads<T>(
    profile: string,
    page: Page,
    fn: () => Promise<T>,
    savedFile?: () => string | undefined,
    onprogress?: () => void,
    existing?: { download: Download; signal?: AbortSignal },
    signal?: AbortSignal,
  ): Promise<T> {
    const e = this.entries.get(profile)
    const d = e?.downloads
    const ctx = e?.ctx
    if (!e || !d || !ctx) throw new Error('Plugin unavailable. Try again.')
    const check = () => {
      if (e.ctx !== ctx || !this.authorized(e)) throw new Error('profile authorization changed')
    }
    check()
    d.captures++
    const held: {
      session?: Promise<CDPSession>
    } = {}
    const capture = d.router.capture(
      async () => {
        held.session ??= ctx.newCDPSession(unwrapBrowserHandle(page))
        const session = await held.session
        check()
        const tree = (await untilAbort(session.send('Page.getFrameTree'), d.gone)) as {
          frameTree: FrameTree
        }
        check()
        return frameIdsOf(tree.frameTree)
      },
      existing ? undefined : onprogress,
    )
    let completed = false
    let savedGuid: string | undefined
    let unobserve = () => {}
    const stopObserving = () => unobserve()
    try {
      await this.applyDownloadBehavior(e, signal)
      check()
      if (existing && onprogress && !existing.signal?.aborted) {
        const file = this.artifactPath(existing.download)
        if (file && path.dirname(file) === d.dir)
          unobserve = d.router.observe(path.basename(file), onprogress)
        existing.signal?.addEventListener('abort', stopObserving, { once: true })
      }
      const result = await fn()
      check()
      const saved = savedFile?.()
      if (saved !== undefined) {
        const relative = path.relative(d.dir, saved)
        if (path.dirname(relative) === '.') savedGuid = relative
      }
      completed = true
      return result
    } finally {
      stopObserving()
      existing?.signal?.removeEventListener('abort', stopObserving)
      capture.end(completed, savedGuid)
      void held.session?.then((s) => s.detach()).catch(() => undefined)
      d.captures--
      await this.applyDownloadBehavior(e, signal, true)
    }
  }
  private finishClose(e: Entry, closing: ClosingBrowser): void {
    if (e.closing !== closing) return
    e.closing = undefined
    const exit = closing.graceful ? 'confirmed' : undefined
    if (closing.ctx && e.ctx === closing.ctx) this.ended(e, closing.ctx, closing.generation, exit)
    else this.releaseLease(e, e.lease, exit)
    if (closing.graceful && e.lease) {
      closing.failed = true
      e.closing = closing
    }
  }
  private beginClose(e: Entry, ctx: BrowserContext | null, graceful: boolean): ClosingBrowser {
    if (!e.closing || (graceful && e.closing.graceful && e.closing.failed)) {
      const request = graceful
        ? () => closeChromiumGracefully(ctx?.browser() ?? null, this.dir(e.name), this.closeMs)
        : undefined
      e.closing = startChromeClose(ctx, e.generation, request, (closing) =>
        this.finishClose(e, closing),
      )
    }
    return e.closing
  }
  private async closeNow(
    e: Entry,
    signal?: AbortSignal,
    ctx = e.closing?.ctx ?? e.ctx,
  ): Promise<void> {
    if (!ctx && !e.closing) {
      this.releaseLease(e)
      return
    }
    const closing = this.beginClose(e, ctx, e.closing?.failed === true)
    const closed = settledWithin(closing.closed, this.closeMs).then(async (finished) => ({
      ok: finished && (await closing.closed),
    }))
    if (closing.graceful) {
      const result = await (signal ? untilAbort(closed, signal) : closed)
      if (result.ok) return
      throw new Error('Chrome hasn’t closed. Try again.')
    }
    await settleManagedChromeClose(
      e,
      ctx,
      closing,
      closed,
      {
        closeMs: this.closeMs,
        exitGraceMs: this.exitGraceMs,
        logger: this.logger,
        killChrome: (stopping) => this.killChrome(this.dir(e.name), stopping),
      },
      signal,
    )
    this.finishClose(e, closing)
  }
  async close(profile: string, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    const e = this.entries.get(profile)
    if (!e) return
    await this.lifecycle(e, async () => {
      signal?.throwIfAborted()
      if (e.ctx || e.closing) await e.barrier.transition(() => this.closeNow(e, signal))
      else this.releaseLease(e)
    })
  }
  async requestClose(profile: string, signal: AbortSignal, onlyWithoutTabs = false): Promise<void> {
    signal.throwIfAborted()
    const existing = this.entries.get(profile)
    if (existing?.closeQueued) return
    if (existing?.closing?.foreign && !existing.closing.failed) return
    const browserWork =
      existing &&
      (existing.ctx ||
        (existing.closing && !existing.closing.foreign) ||
        existing.lease ||
        existing.lifePending)
    const quit = this.opts.requestForeignQuit
    const target = quit && !onlyWithoutTabs ? this.opts.foreignCloseTarget?.(profile) : undefined
    if (!browserWork && !target && !this.serializer.hasPending(profile)) return
    const e = existing ?? this.entry(profile)
    if (e.closing && !e.closing.graceful) throw new Error('Chrome is already closing.')
    e.foreignCloseFailed = false
    e.closeQueued = true
    void this.exclusive(profile, () =>
      this.lifecycle(e, () =>
        e.barrier.transition(async () => {
          if (target && quit) {
            if (target.current())
              beginForeignChromeClose(e, target, quit, this.shutdown.signal, this.closeMs, (done) =>
                this.finishClose(e, done),
              )
            else e.foreignCloseFailed = true
            return
          }
          const ctx = e.closing?.ctx ?? e.ctx
          if (onlyWithoutTabs && (!ctx || ctx.pages().length > 0)) return
          if (ctx || (e.closing && !e.closing.foreign) || e.lease) this.beginClose(e, ctx, true)
        }),
      ),
    )
      .finally(() => {
        e.closeQueued = false
      })
      .catch(() => this.logger.warn('could not start graceful Chrome close'))
  }
  closeStatus(profile: string, sharedInUse = false): 'closing' | 'unconfirmed' | undefined {
    const e = this.entries.get(profile)
    if (e?.closeQueued) return 'closing'
    const closing = e?.closing
    if (closing?.graceful) return closing.failed ? 'unconfirmed' : 'closing'
    if (e?.foreignCloseFailed) {
      if (e.ctx || e.lease || sharedInUse) return 'unconfirmed'
      e.foreignCloseFailed = false
    }
  }
  async closeAll(): Promise<void> {
    this.shutdown.abort()
    await Promise.all(
      [...this.entries.values()].map((e) => this.closeNow(e).catch(() => undefined)),
    )
  }
  async newPage(profile: string, opts: Parameters<ProfileBrowser['newPage']>[1]): Promise<Page> {
    opts.signal?.throwIfAborted()
    const e = this.entries.get(profile)
    const ctx = e?.ctx
    if (e && !this.authorized(e)) throw new Error('profile authorization changed')
    if (!e || !ctx || !e.windows) throw new Error('profile is not open')
    const emptyLaunchWindow =
      e.initial.length > 0 &&
      (e.windowContext ?? ctx).pages().every((page) => e.initial.includes(page) && isBlank(page))
    const reuse = !opts.windowOf && emptyLaunchWindow ? e.initial.find(isBlank) : undefined
    e.initial = []
    if (reuse) return reuse
    return e.windows.open({
      ...opts,
      newWindow: opts.newWindow,
    })
  }
  profileRenamed(profile: string): void {
    void this.entries.get(profile)?.helper?.renamed()
  }
  async blockSites(profile: string, signal?: AbortSignal): Promise<BlockGap | undefined> {
    const e = this.entries.get(profile)
    const sites = () => this.opts.blockedSites?.() ?? []
    if (e?.ctx && e.helper) return e.helper.block(sites, signal)
    if (!sites().length) return undefined
    if (e?.ctx || this.opts.extensionsFor?.(profile) !== true) return 'extensions-off'
    return this.opts.helperFor?.(profile) === 'off' ? 'off' : undefined
  }
  /** The person turned the helper on: installed now in a running visible profile, else at its next. */
  async turnHelperOn(profile: string, signal?: AbortSignal): Promise<void> {
    const e = this.entries.get(profile)
    if (this.opts.authorization) this.opts.authorization(profile)
    if (e?.ctx && !this.authorized(e)) throw new Error('profile authorization changed')
    this.opts.rememberHelper?.(profile, 'turning-on')
    const turningOn = e?.helper?.turnOn()
    if (!turningOn) return
    await (signal ? untilAbort(turningOn, signal) : turningOn)
    await this.blockSites(profile, signal)
  }
  knownWindowId(profile: string, page: Page): number | undefined {
    return this.entries.get(profile)?.windows?.knownWindowId(page)
  }
  async windowId(profile: string, page: Page, signal?: AbortSignal): Promise<number> {
    const windows = this.entries.get(profile)?.windows
    if (!windows) throw new Error('profile is not open')
    return windows.windowId(page, signal)
  }
  async usePage(profile: string, page: Page, signal?: AbortSignal): Promise<void> {
    const windows = this.entries.get(profile)?.windows
    if (!windows) throw new Error('profile is not open')
    await windows.used(page, signal)
  }
  onPage(profile: string, cb: (page: Page) => void): () => void {
    const e = this.entry(profile)
    e.pageListeners.add(cb)
    for (const page of e.windows?.admittedPages() ?? []) cb(page)
    return () => e.pageListeners.delete(cb)
  }
  onClosed(profile: string, cb: (generation: number) => void): () => void {
    const e = this.entry(profile)
    e.closedListeners.add(cb)
    return () => e.closedListeners.delete(cb)
  }
  async waitAllPagesClosed(
    profile: string,
    timeoutMs: number,
  ): Promise<'pages-closed' | 'timeout'> {
    const e = this.entries.get(profile)
    const ctx = e?.ctx
    if (!e || !ctx) return 'pages-closed'
    e.waiters++
    const started = Date.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    let poll: ReturnType<typeof setInterval> | undefined
    let reason = 'timeout'
    const because = <T>(why: string, outcome: T): T => {
      reason = why
      return outcome
    }
    try {
      return await Promise.race([
        allPagesClosed(ctx).then((o) => because('pages-closed', o)),
        new Promise<'pages-closed'>((resolve) =>
          ctx.once('close', () => resolve(because('context-closed', 'pages-closed'))),
        ),
        new Promise<'pages-closed'>((resolve) =>
          ctx
            .browser()
            ?.once('disconnected', () => resolve(because('disconnected', 'pages-closed'))),
        ),
        new Promise<'pages-closed'>((resolve) => {
          let empty = 0
          poll = setInterval(() => {
            empty = ctx.pages().length === 0 ? empty + 1 : 0
            if (ctx.browser()?.isConnected() === false)
              resolve(because('poll-disconnected', 'pages-closed'))
            else if (empty >= 2) resolve(because('poll-no-pages', 'pages-closed'))
          }, this.pollMs)
          poll.unref?.()
        }),
        new Promise<'timeout'>((resolve) => {
          timer = setTimeout(() => resolve('timeout'), timeoutMs)
        }),
      ])
    } finally {
      e.waiters--
      if (timer) clearTimeout(timer)
      if (poll) clearInterval(poll)
      this.logger.info('window wait ended', {
        reason,
        ms: Date.now() - started,
      })
    }
  }
  exclusive<T>(profile: string, fn: () => Promise<T>): Promise<T> {
    return this.serializer.runExclusive(profile, fn)
  }
  /** A person may remove closed data only while no browser work can acquire it. */
  removeWhenIdle(
    profile: string,
    remove: () => void | Promise<void>,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.exclusive(profile, async () => {
      const e = this.entry(profile)
      const busy = () =>
        e.ctx !== null ||
        e.lifePending > 0 ||
        e.waiters > 0 ||
        e.barrier.inFlight() > 0 ||
        e.barrier.isTransitioning()
      if (e.removing || busy()) throw new ProfileInUseError()
      e.removing = true
      try {
        if (e.closing) await this.closeNow(e, signal)
        if (await this.lockHeld(this.dir(profile), signal)) throw new ProfileInUseError()
        signal?.throwIfAborted()
        if (busy()) throw new ProfileInUseError()
        await remove()
      } finally {
        e.removing = false
      }
    })
  }
  operate<T>(profile: string, fn: () => Promise<T>): Promise<T> {
    const e = this.entry(profile)
    if (e.removing) return Promise.reject(new ProfileInUseError())
    if (e.closeQueued || e.closing?.graceful) return Promise.reject(new OperationBlockedError())
    const ctx = e.ctx
    const check = () => {
      if (this.opts.profileExists?.(profile) === false) throw new Error('profile does not exist')
      if (e.ctx !== ctx || (ctx && !this.authorized(e)))
        throw new Error('profile authorization changed')
    }
    return e.barrier.runOp(async () => {
      check()
      const result = await fn()
      check()
      return result
    })
  }
}
