import { checkToolAuthorization } from './authorization.js'
import { untilAbort } from '../browser/waitForBrowser.js'
import { PrivateDownloadFiles } from '../browser/privateDownloadFiles.js'
import { privateFolder } from '../privatePaths.js'
import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable, Transform } from 'node:stream'
import type { BrowserContext, Download, Page } from 'playwright-core'
import { MAX_DOWNLOAD_BYTES, dayFolder, reserveFile, sanitizeDownloadName } from '../files.js'
import { ToolError } from './schema.js'
import { refuseBlocked } from './blocking.js'
import { checkDownloadUrl, raceTimeout } from './common.js'
import type { ToolDeps } from './common.js'
import type { TabState } from '../tabs.js'

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}
export function dropPending(tab: TabState, download: Download): void {
  tab.pendingDownloads = tab.pendingDownloads.filter((d) => d.download !== download)
}
export function waitForDownload(
  page: Page,
  ms: number,
  accepts: (download: Download) => Promise<boolean> | boolean,
  signal?: AbortSignal,
): Promise<Download> {
  return new Promise((resolve, reject) => {
    let done = false
    const finish = (error?: unknown, download?: Download) => {
      if (done) return
      done = true
      clearTimeout(timer)
      page.off('download', arrived)
      page.off('close', pageGone)
      page.off('crash', pageGone)
      signal?.removeEventListener('abort', abort)
      if (error !== undefined) reject(error)
      else resolve(download!)
    }
    const abort = () => finish(signal?.reason)
    const pageGone = () => finish(new ToolError('the tab closed before its download arrived'))
    const arrived = (download: Download) => {
      void Promise.resolve()
        .then(() => accepts(download))
        .then((accepted) => {
          if (accepted) finish(undefined, download)
        }, finish)
    }
    const timer = setTimeout(
      () =>
        finish(
          Object.assign(
            new Error(`timeout: no download started within ${Math.ceil(ms / 1000)} s`),
            { name: 'TimeoutError' },
          ),
        ),
      ms,
    )
    page.on('download', arrived)
    page.on('close', pageGone)
    page.on('crash', pageGone)
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
    // A tab that closed while the wait was set up doesn't say so again.
    if (page.isClosed()) pageGone()
  })
}
class DownloadTooLarge extends Error {}
const MAX_REDIRECTS = 10
/** Node itself gives up on a site that has not begun to answer after five minutes. */
export const MAX_ANSWER_MS = 300_000
function downloadCounter(deps: ToolDeps) {
  let bytes = 0
  const cap = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      try {
        checkToolAuthorization(deps)
      } catch (error) {
        cb(error as Error)
        return
      }
      bytes += chunk.length
      if (chunk.length > 0) deps.activity?.('download-received')
      if (bytes > MAX_DOWNLOAD_BYTES) cb(new DownloadTooLarge())
      else cb(null, chunk)
    },
  })
  return { cap, bytes: () => bytes }
}
/** Reserves a new file in today's downloads folder. */
function todaysFile(deps: ToolDeps, name: string) {
  const dir = path.join(deps.downloadsRoot, dayFolder((deps.now ?? (() => new Date()))()))
  privateFolder(path.dirname(deps.downloadsRoot), deps.downloadsRoot, true)
  privateFolder(deps.downloadsRoot, dir, true)
  const privateFiles = new PrivateDownloadFiles(deps.downloadsRoot)
  return { ...reserveFile(dir, sanitizeDownloadName(name)), privateFiles }
}
export async function fetchToDisk(
  deps: ToolDeps,
  ctx: BrowserContext,
  start: string,
  ms: number,
): Promise<Record<string, unknown>> {
  let url = start
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const cookie = (await ctx.cookies(url)).map((c) => `${c.name}=${c.value}`).join('; ')
    checkToolAuthorization(deps)
    // The limit ends with the site's first answer: a file that is arriving takes the time it needs.
    const silent = new AbortController()
    const timer = setTimeout(
      () =>
        silent.abort(
          new ToolError(
            `the site did not begin to answer within ${Math.ceil(ms / 1000)} s; timeoutMs can be up to ${MAX_ANSWER_MS} for a site that needs longer`,
          ),
        ),
      ms,
    )
    // BroCrew gives up on a call that shows no sign of life for 60 seconds.
    const waiting = setInterval(() => deps.activity?.('waiting-for-site'), 20_000)
    const res = await fetch(url, {
      redirect: 'manual',
      signal: deps.signal ? AbortSignal.any([silent.signal, deps.signal]) : silent.signal,
      headers: cookie ? { cookie } : {},
    })
      .catch((error: unknown) => {
        if (!(error instanceof TypeError)) throw error
        // Node says only "fetch failed"; the reason is in its cause.
        const { code } = (error.cause ?? {}) as { code?: string }
        throw new ToolError(`the server could not be reached${code ? ` (${code})` : ''}`)
      })
      .finally(() => {
        clearTimeout(timer)
        clearInterval(waiting)
      })
    try {
      checkToolAuthorization(deps)
    } catch (error) {
      await res.body?.cancel().catch(() => undefined)
      throw error
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel().catch(() => undefined)
      url = checkDownloadUrl(new URL(res.headers.get('location') as string, url).href)
      refuseBlocked(deps, url)
      continue
    }
    try {
      if (!res.ok || !res.body) throw new ToolError(`the server answered ${res.status}`)
      const declared = Number(res.headers.get('content-length'))
      if (Number.isFinite(declared) && declared > MAX_DOWNLOAD_BYTES)
        throw new ToolError('the file is larger than 200 MB and was not saved')
      const disposition = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(
        res.headers.get('content-disposition') ?? '',
      )?.[1]
      let urlName = ''
      try {
        urlName = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '')
      } catch {
        /* Continue without this optional result. */
      }
      const { fd, target, privateFiles } = todaysFile(
        deps,
        disposition ? safeDecode(disposition) : urlName,
      )
      const received = downloadCounter(deps)
      try {
        await pipeline(
          Readable.fromWeb(res.body as never),
          received.cap,
          fs.createWriteStream(target, { fd }),
          { signal: deps.signal },
        )
        checkToolAuthorization(deps)
        deps.activity?.('download-saved')
      } catch (e) {
        privateFiles.remove(target)
        if (e instanceof DownloadTooLarge)
          throw new ToolError('the file is larger than 200 MB and was discarded')
        throw e
      }
      return {
        path: target,
        bytes: received.bytes(),
        status: res.status,
        contentType: res.headers.get('content-type'),
      }
    } finally {
      await res.body?.cancel().catch(() => undefined)
    }
  }
  throw new ToolError('too many redirects')
}
export async function saveDownload(
  deps: ToolDeps,
  profile: string,
  download: Download,
  ms: number,
  savedFile?: (file: string) => void,
  completionMs?: number,
): Promise<Record<string, unknown>> {
  let cancellation: Promise<void> | undefined
  const cancel = () =>
    (cancellation ??= deps.browser
      .cancelPrivateDownload?.(profile, download)
      .catch(() => undefined))
  const wait = async <T>(pending: Promise<T>, onLate?: (value: T) => void): Promise<T> => {
    try {
      return await (deps.signal ? untilAbort(pending, deps.signal, onLate) : pending)
    } catch (error) {
      if (deps.signal?.aborted) await cancel()
      throw error
    }
  }
  if (
    deps.browser.downloadIsPrivate &&
    !(await wait(raceTimeout(deps.browser.downloadIsPrivate(profile, download), ms)))
  )
    throw new ToolError('the download failed')
  let tmp: string | null
  try {
    const pending =
      completionMs === undefined ? download.path() : raceTimeout(download.path(), completionMs)
    tmp = await wait(pending)
    checkToolAuthorization(deps)
  } catch (e) {
    await cancel()
    throw e
  }
  if (!tmp) throw new ToolError('the download failed')
  if (!fs.existsSync(tmp)) {
    const placed = deps.browser.downloadPlacedFile?.(profile, download)
    if (!placed)
      throw new ToolError(
        'Chrome saved the download itself, but the file was not found in the plugin downloads folder',
      )
    return { ...placed, savedBy: 'chrome' }
  }
  if (deps.browser.downloadFileIsPrivate?.(profile, tmp) === false)
    throw new ToolError('the download failed')
  const tooLarge = new ToolError('the download is larger than 200 MB and was discarded')
  let copied = false
  try {
    if (fs.statSync(tmp).size > MAX_DOWNLOAD_BYTES) throw tooLarge
    const source = await wait(download.createReadStream(), (late) => late?.destroy())
    checkToolAuthorization(deps)
    if (!source) throw new ToolError('the download failed')
    const { fd, target, privateFiles } = todaysFile(deps, download.suggestedFilename())
    const received = downloadCounter(deps)
    try {
      await pipeline(source, received.cap, fs.createWriteStream(target, { fd }), {
        signal: deps.signal,
      })
      checkToolAuthorization(deps)
      deps.activity?.('download-saved')
    } catch (e) {
      privateFiles.remove(target)
      throw e instanceof DownloadTooLarge ? tooLarge : e
    }
    savedFile?.(tmp)
    copied = true
    return { path: target, bytes: received.bytes() }
  } finally {
    if (copied) await deps.browser.deletePrivateDownload?.(profile, download).catch(() => undefined)
  }
}
