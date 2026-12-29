import type { FileChooser, Locator } from 'playwright-core'
import { openGuardedFile } from '../localFileGuard.js'
import { MAX_UPLOAD_FILES, MAX_UPLOAD_TOTAL_BYTES, mimeFor } from '../files.js'
import { PENDING_DOWNLOAD_MS, type TabState } from '../tabs.js'
import { untilAbort } from '../browser/waitForBrowser.js'
import { checkToolAuthorization } from './authorization.js'
import { refuseBlocked } from './blocking.js'
import { ToolError } from './schema.js'
import {
  actOnTab,
  checkDownloadUrl,
  generationOf,
  locate,
  openableUrl,
  profileName,
  ref,
  tabId,
  DEFAULT_TIMEOUT_MS,
  timeoutMs,
  timeoutOf,
  url,
  usableProfile,
  useTab,
  withNotes,
} from './common.js'
import type { ToolDef, ToolDeps } from './common.js'
import { clickElement } from './clickInput.js'
import {
  MAX_ANSWER_MS,
  dropPending,
  fetchToDisk,
  saveDownload,
  waitForDownload,
} from './downloads.js'

type FilePayload = { name: string; mimeType: string; buffer: Buffer }

async function uploadFiles(
  tab: TabState,
  loc: Locator,
  files: FilePayload[],
  deps: ToolDeps,
  ms: number,
): Promise<void> {
  const deadline = Date.now() + ms
  const remaining = () => Math.max(1, deadline - Date.now())
  const direct = await loc.evaluate(
    (element) => {
      if (element.matches('input[type=file]')) return true
      if (element.closest('button, input, [role=button], a, [role=link]')) return false
      return element.closest('label')?.control?.matches('input[type=file]') === true
    },
    undefined,
    { timeout: remaining(), signal: deps.signal },
  )
  if (direct) {
    await loc.setInputFiles(files, { timeout: remaining(), signal: deps.signal })
    return
  }

  let opened: FileChooser | undefined
  const chooser = new Promise<FileChooser>((resolve) => {
    tab.fileChooser.accept = (fileChooser) => {
      opened = fileChooser
      resolve(fileChooser)
    }
  })
  try {
    await clickElement(deps, loc, { button: 'left', clickCount: 1 }, remaining())
    const timeout = AbortSignal.timeout(remaining())
    const signal = deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout
    const selected = await untilAbort(chooser, signal).catch((error: unknown) => {
      if (deps.signal?.aborted) throw new ToolError('cancelled before a file chooser opened')
      if (timeout.aborted) throw new ToolError('the clicked control did not open a file chooser')
      throw error
    })
    checkToolAuthorization(deps)
    await selected.setFiles(files, { timeout: remaining(), signal: deps.signal })
  } finally {
    tab.fileChooser.accept = undefined
    if (opened)
      void opened
        .element()
        .dispose()
        .catch(() => undefined)
  }
}

export function buildFileToolDefs(): ToolDef[] {
  return [
    {
      spec: {
        name: 'upload_file',
        description:
          'Upload local files using the ref of a file input or the visible control that opens its chooser. The tool clicks a custom upload control to open the chooser. Only files under {roots}, up to 50 MB each, are allowed; the bytes are passed to the page, not the path.',
        props: {
          tabId,
          ref,
          paths: {
            type: 'array',
            description: 'Absolute file paths (or ~/...).',
            maxItems: MAX_UPLOAD_FILES,
            minItems: 1,
            itemMaxLength: 1000,
          },
          timeoutMs,
        },
        required: ['tabId', 'ref', 'paths'],
        files: ['paths'],
      },
      async run(a, deps) {
        const ms = timeoutOf(a)
        const files: FilePayload[] = []
        let total = 0
        for (const p of a.paths as string[]) {
          const file = openGuardedFile(p, deps.guard())
          try {
            total += file.size
            if (total > MAX_UPLOAD_TOTAL_BYTES)
              throw new ToolError('the files are too large together (100 MB)')
            files.push({
              name: file.name,
              mimeType: mimeFor(file.name),
              buffer: file.readAll(),
            })
          } finally {
            file.close()
          }
        }
        const { notes } = await actOnTab(deps, a, ({ tab, page }) =>
          uploadFiles(tab, locate(tab, page, a.ref as string), files, deps, ms),
        )
        return withNotes({ ok: true, files: files.length }, notes)
      },
    },
    {
      spec: {
        name: 'download',
        description:
          'Start and save a download in one call: give exactly one of ref (click the element) or url (navigate this tab). Capture is armed before the action. Saved under {downloads}/<date>/; returns the saved path. Only the first download this tab starts during the call is taken; downloads in other tabs are never taken. Max 200 MB.',
        props: { tabId, ref, url, timeoutMs },
        required: ['tabId'],
      },
      async run(a, deps) {
        if ((a.ref === undefined) === (a.url === undefined))
          throw new ToolError('give exactly one of ref or url')
        const target = a.url === undefined ? undefined : openableUrl(deps, a.url as string)
        const ms = timeoutOf(a)
        const { value, notes } = await actOnTab(deps, a, async ({ tab, page }) => {
          const loc = target === undefined ? locate(tab, page, a.ref as string) : null
          if (target !== undefined) tab.refs = null
          let savedFile: string | undefined
          const save = async () => {
            const eventStop = new AbortController()
            const eventSignal = deps.signal
              ? AbortSignal.any([deps.signal, eventStop.signal])
              : eventStop.signal
            const observedDownload = waitForDownload(
              page,
              ms,
              (download) => deps.browser.downloadIsPrivate?.(tab.profile, download) ?? true,
              eventSignal,
            )
            const action = (
              target === undefined
                ? loc!.click({ timeout: ms, signal: deps.signal })
                : page
                    .goto(target, { waitUntil: 'commit', timeout: ms, signal: deps.signal })
                    .catch((error: unknown) => {
                      // Chrome ends a navigation when it becomes a download. This
                      // alone is not success: the matching download must still arrive.
                      if (
                        !(error instanceof Error) ||
                        !/net::ERR_ABORTED|Download is starting/i.test(error.message)
                      )
                        throw error
                    })
            ).catch((error: unknown) => {
              eventStop.abort(error)
              throw error
            })
            const [observed, acted] = await Promise.allSettled([observedDownload, action])
            if (acted.status === 'rejected') throw acted.reason
            if (observed.status === 'rejected') throw observed.reason
            const download = observed.value
            dropPending(tab, download)
            return saveDownload(
              deps,
              tab.profile,
              download,
              ms,
              (file) => {
                savedFile = file
              },
              typeof a.timeoutMs === 'number' ? ms : undefined,
            )
          }
          return deps.browser.captureDownloads(
            tab.profile,
            page,
            save,
            () => savedFile,
            () => deps.activity?.('download-received'),
            undefined,
            deps.signal,
          )
        })
        return withNotes(value, notes)
      },
    },
    {
      spec: {
        name: 'wait_for_download',
        description:
          'Wait for and save a download this tab starts independently, from a page timer or script, or from a user in a visible window. For an agent-triggered click or navigation, use download with ref or url to arm capture and trigger the action in one call. Only one tool call runs at a time: another tool cannot trigger the download while this wait is active. A private download from an earlier agent call in the last 60 s also counts. Saved like download; returns the path. A private download kept before this call can return savedBy:"chrome" with its private path. Downloads begun outside an agent call use normal Chrome downloads and are not taken by this tool. Start the wait before an independent event to get a copy under the agent downloads folder. Only this tab\'s first download during the wait is taken (downloads in other tabs go to the private plugin downloads folder as usual); one the user starts in this same tab during the wait may be the one taken. Max 200 MB.',
        props: { tabId, timeoutMs },
        required: ['tabId'],
      },
      async run(a, deps) {
        const ms = timeoutOf(a)
        const tab = await useTab(deps, a)
        const now = Date.now()
        tab.pendingDownloads = tab.pendingDownloads.filter((d) => now - d.at <= PENDING_DOWNLOAD_MS)
        const waiting = tab.pendingDownloads.shift()
        let savedFile: string | undefined
        const save = async () => {
          const download =
            waiting?.download ??
            (await waitForDownload(
              tab.page,
              ms,
              (download) => deps.browser.downloadIsPrivate?.(tab.profile, download) ?? true,
              deps.signal,
            ))
          dropPending(tab, download)
          return deps.browser.operate(tab.profile, () =>
            saveDownload(
              deps,
              tab.profile,
              download,
              ms,
              (file) => {
                savedFile = file
              },
              typeof a.timeoutMs === 'number' ? ms : undefined,
            ),
          )
        }
        return {
          json: await deps.browser.captureDownloads(
            tab.profile,
            tab.page,
            save,
            () => savedFile,
            () => deps.activity?.('download-received'),
            waiting ? { download: waiting.download, signal: deps.signal } : undefined,
            deps.signal,
          ),
        }
      },
    },
    {
      spec: {
        name: 'download_url',
        description:
          "Fetch a file by URL with the profile's cookies (signed-in downloads, e.g. a PDF link) and save it like download. Give tabId, or profile (uses one of its open tabs). http(s) only, max 200 MB, the file is not opened in a tab.",
        props: {
          tabId: {
            ...tabId,
            description: "A tab whose profile's cookies are used.",
          },
          profile: profileName,
          url: {
            ...url,
            description: 'HTTP(S) URL only; file URLs and local paths are not supported.',
          },
          timeoutMs: {
            type: 'number',
            description: `How long the site may take to begin answering, in ms (default ${DEFAULT_TIMEOUT_MS}, max ${MAX_ANSWER_MS}). A file that is arriving is not cut off.`,
            integer: true,
            min: 1,
            max: MAX_ANSWER_MS,
          },
        },
        required: ['url'],
      },
      async run(a, deps) {
        const ms = timeoutOf(a)
        if ((a.tabId === undefined) === (a.profile === undefined))
          throw new ToolError('give exactly one of tabId and profile')
        const target = checkDownloadUrl(a.url as string)
        if (target === 'about:blank') throw new ToolError('the URL is not valid')
        refuseBlocked(deps, target)
        let tab
        if (a.tabId !== undefined) tab = deps.tabs.resolve(a.tabId as string, generationOf(deps))
        else {
          usableProfile(deps, a.profile as string)
          tab = deps.tabs.list(generationOf(deps), a.profile as string)[0]
          if (!tab)
            throw new ToolError(
              `profile "${a.profile as string}" has no open tab — call open_tab first`,
            )
        }
        usableProfile(deps, tab.profile)
        const t = tab
        await deps.browser.operate(t.profile, async () => {
          await deps.browser.usePage(t.profile, t.page, deps.signal)
          deps.tabs.resolve(t.id, generationOf(deps))
          usableProfile(deps, t.profile)
        })
        // Chrome only gives the cookies; the file comes without it. So a file that is still arriving
        // doesn't hold up a person who closes the profile, and isn't lost when Chrome goes away.
        return {
          json: await fetchToDisk(deps, t.page.context(), target, ms),
        }
      },
    },
  ]
}
