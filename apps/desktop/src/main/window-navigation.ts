import { isPageUrl, pageFile } from '../shared/page-url'
import { normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserWindow, Session, WebContents } from 'electron'
import { PRESSED_CHANNEL } from '../shared/app-navigation'
import { PDF_VIEWER_ORIGIN } from '../shared/content-security-policy'

/** A navigated document inherits this window’s preload. Admit only the renderer entry the app loads. */
export interface AppDocument {
  /** The packaged renderer entry: the same absolute path `loadFile` is given. */
  readonly indexHtml: string
  /**
   * electron-vite's dev server (`ELECTRON_RENDERER_URL`). When set, it is the entry and `indexHtml`
   * is never opened.
   */
  readonly devServerUrl?: string | undefined
}

/** The dev server's entry path under its base, with or without a trailing slash or index.html. */
function isEntryPath(pathname: string, serverPathname: string): boolean {
  const fold = (path: string): string => (path.endsWith('/') ? path.slice(0, -1) : path)
  const entry = fold(serverPathname)
  return pathname === entry || pathname === `${entry}/` || pathname === `${entry}/index.html`
}

function parseUrl(candidate: string): URL | null {
  try {
    return new URL(candidate)
  } catch {
    return null
  }
}

/** Compare parsed URL components so a shared string prefix cannot stand in for the same origin. */
export function permitsNavigation(document: AppDocument, candidate: string): boolean {
  const target = parseUrl(candidate)
  if (!target) return false
  return document.devServerUrl === undefined
    ? isPackagedDocument(document.indexHtml, target)
    : isDevDocument(document.devServerUrl, target)
}

/** Normalized local paths, case-sensitive, without resolving symlinks. */
function isPackagedDocument(indexHtml: string, target: URL): boolean {
  if (target.protocol !== 'file:') return false
  if (target.host !== '') return false
  let path: string
  try {
    path = fileURLToPath(target)
  } catch {
    return false
  }
  return normalize(path) === normalize(indexHtml)
}

function isDevDocument(devServerUrl: string, target: URL): boolean {
  const server = parseUrl(devServerUrl)
  if (!server) return false
  // `origin` is the string 'null' for every opaque scheme (`file:`, `data:`, `about:`), so those
  // would all compare equal.
  if (server.origin === 'null' || target.origin === 'null') return false
  if (target.origin !== server.origin) return false
  return isEntryPath(target.pathname, server.pathname)
}

/**
 * A page of Chromium's PDF viewer. Compared part by part: its origin reads 'null' outside Chromium.
 */
function isTheViewer(candidate: string): boolean {
  const target = parseUrl(candidate)
  return (
    target !== null &&
    `${target.protocol}//${target.host}` === PDF_VIEWER_ORIGIN &&
    target.username === '' &&
    target.password === '' &&
    target.port === ''
  )
}

/**
 * A `blob:` URL the app's own document minted, judged by its inner URL: a `blob:file:` origin is
 * opaque.
 */
function isOwnBlob(document: AppDocument, candidate: string): boolean {
  const target = parseUrl(candidate)
  if (!target || target.protocol !== 'blob:') return false
  const inner = parseUrl(target.pathname)
  if (!inner) return false
  if (document.devServerUrl === undefined) return inner.protocol === 'file:' && inner.host === ''
  const server = parseUrl(document.devServerUrl)
  return server !== null && server.origin !== 'null' && inner.origin === server.origin
}

/**
 * The only subframes this window loads: a saved web page, sandboxed by its own policy, directly under
 * the window; and a kept PDF in Chromium's viewer, which cannot be sandboxed (it never loads with any
 * `sandbox` value).
 *
 * For a PDF two navigations are admitted: the app's own `blob:` in a frame directly under the window, and the
 * viewer's URL under a viewer page that sits under that blob frame.
 *
 * It must stay this narrow. A `blob:` frame has the app's origin, so script in it reaches the
 * window's `api` through `parent`, and `script-src 'self'` on a `file:` origin admits any local
 * file. So the window frames only a kept PDF (kept-file-urls.ts), and never makes a blob of an SVG,
 * which could run script in its origin. The content security policy does not hold
 * `chrome-extension:` either, and a `data:` frame raises no `will-frame-navigate`: `frame-src`
 * keeps that out.
 *
 * @param ancestors URLs above the navigating frame, nearest first, without the window's own frame.
 */
export function permitsSubframe(
  document: AppDocument,
  candidate: string,
  ancestors: readonly string[],
): boolean {
  if (isPageUrl(candidate) || isOwnBlob(document, candidate)) return ancestors.length === 0
  if (!isTheViewer(candidate)) return false
  const [viewer, blob, ...beyond] = ancestors
  return (
    viewer !== undefined &&
    isTheViewer(viewer) &&
    blob !== undefined &&
    isOwnBlob(document, blob) &&
    beyond.length === 0
  )
}

interface FrameInTheTree {
  readonly url: string
  readonly parent: FrameInTheTree | null
}

/** The URLs above a frame, or `null` for no frame or the window's own, which are refused. */
function ancestorsOf(frame: FrameInTheTree | null | undefined): string[] | null {
  if (!frame?.parent) return null
  const ancestors: string[] = []
  for (let above = frame.parent; above?.parent; above = above.parent) ancestors.push(above.url)
  return ancestors
}

const withoutAQuery = (url: string): string => url.split(/[?#]/, 1)[0]!

/** Only web links go to the OS browser. */
export function externalTarget(candidate: string): string | null {
  const target = parseUrl(candidate)
  if (!target) return null
  return target.protocol === 'http:' || target.protocol === 'https:' ? candidate : null
}

/** The kept-PDF exception applies on `will-frame-navigate` only. */
export const GUARDED_NAVIGATION_EVENTS = [
  'will-navigate',
  'will-redirect',
  'will-frame-navigate',
] as const

/** How long after a press a page may open what was pressed. */
const A_PRESS_COUNTS_FOR_MS = 5_000

/**
 * Whether something may leave the window now. A saved page can ask by itself, and the browser doesn't
 * say who asks: while one shows, each press opens one thing.
 */
function afterAPress(
  contents: WebContents,
  hearOthers: HearsPresses,
): { mayOpen(): boolean; aPageLoads(): void } {
  let pressedAt = 0
  const pressed = (): void => void (pressedAt = Date.now())
  contents.on('before-mouse-event', (_event, { type }) => {
    if (type === 'mouseUp') pressed()
  })
  contents.on('before-input-event', (_event, { type, key }) => {
    if (type !== 'keyDown' || (key !== 'Enter' && key !== ' ')) return
    // What a key presses in the window's own document is heard as a click; the rest is typing.
    if (contents.focusedFrame !== null && contents.focusedFrame !== contents.mainFrame) pressed()
  })
  hearOthers(pressed)
  return {
    mayOpen: () => {
      if (!contents.mainFrame.frames.some((frame) => isPageUrl(frame.url))) return true
      const may = Date.now() - pressedAt < A_PRESS_COUNTS_FOR_MS
      pressedAt = 0
      return may
    },
    // The press that opened the page is not one in it.
    aPageLoads: () => (pressedAt = 0),
  }
}

type HearsPresses = (pressed: () => void) => void

const WM_PARENTNOTIFY = 0x0210
const WM_POINTERDOWN = 0x0246

/**
 * The presses Electron raises no mouse or key event for: a finger, which Windows tells the window
 * of, and in the window's own document also a screen reader's.
 */
export const pressesWithoutAMouse =
  (window: BrowserWindow, onWindows = process.platform === 'win32'): HearsPresses =>
  (pressed) => {
    if (onWindows)
      window.hookWindowMessage(WM_PARENTNOTIFY, (what) => {
        if (what.readUInt16LE(0) === WM_POINTERDOWN) pressed()
      })
    window.webContents.ipc.on(PRESSED_CHANNEL, pressed)
  }

/**
 * A saved page may not show system notifications or use a device, also not from a frame it makes,
 * whose address says nothing. Only the window itself and the PDF viewer may.
 */
export function refusePermissionsToPages(session: Session): void {
  session.setPermissionRequestHandler((_contents, _permission, answer, asks) =>
    answer(asks.isMainFrame || asks.requestingUrl.startsWith(`${PDF_VIEWER_ORIGIN}/`)),
  )
}

/** Websites keep what they remember here, apart from the window's own, until BroCrew quits. */
const WEBSITES = 'websites'

/**
 * A website in the right panel, which Electron gives a process of its own and nothing of this
 * window's. Electron would allow it every device. A link that wants a new window opens in its place.
 */
function keepWebsitesApart(contents: WebContents): void {
  contents.on('will-attach-webview', (_event, asked) => void (asked.partition = WEBSITES))
  contents.on('did-attach-webview', (_event, website) => {
    website.session.setPermissionCheckHandler(() => false)
    website.session.setPermissionRequestHandler((_contents, _permission, answer) => answer(false))
    website.setWindowOpenHandler(({ url }) => {
      if (externalTarget(url)) website.loadURL(url).catch(() => {})
      return { action: 'deny' }
    })
  })
}

/** Attach to the preload-bearing window. Refuse window opens to keep that scope local. */
export function installNavigationGuard(
  contents: WebContents,
  document: AppDocument,
  openExternal: (url: string) => void,
  /**
   * Opens a page or another file that a saved page links to. True where only the frame itself can
   * show it: a page on a server.
   */
  openBeside: (document: string, path: string) => boolean = () => false,
  hearOthers: HearsPresses = () => {},
): void {
  const press = afterAPress(contents, hearOthers)
  /** True where nothing outside the frame can show it. */
  const handOver = (url: string): boolean => {
    if (!press.mayOpen()) return false
    const outside = externalTarget(url)
    if (outside) openExternal(outside)
    const beside = isPageUrl(url) ? pageFile(url) : null
    return beside !== null && openBeside(beside.document, beside.path)
  }
  /**
   * Electron stops a gesture once cancelled, so its first navigation event hands it to the browser.
   * Only the redirect event can carry the app's own programmatic load.
   */
  const refuse =
    (policy: {
      readonly ourDocumentIsALoad: boolean
      readonly isAGesture: boolean
      /** The one event a kept PDF loads by. */
      readonly framesAPdf: boolean
    }) =>
    (details: {
      url: string
      isMainFrame?: boolean
      frame?: FrameInTheTree | null
      preventDefault(): void
    }): void => {
      if (policy.framesAPdf && details.isMainFrame === false) {
        // A frame whose process is gone throws on read, and is refused below.
        try {
          const ancestors = ancestorsOf(details.frame)
          if (ancestors !== null && permitsSubframe(document, details.url, ancestors)) {
            // A link in a saved page leaves its frame: title and source around it are that page's.
            const from = details.frame?.url ?? ''
            if (!isPageUrl(from)) press.aPageLoads()
            // A form without an address sends the page to itself.
            else if (withoutAQuery(from) !== withoutAQuery(details.url) && !handOver(details.url))
              details.preventDefault()
            return
          }
        } catch {
          // refused below
        }
      }
      if (permitsNavigation(document, details.url)) {
        if (policy.ourDocumentIsALoad) return
        // A gesture to our own entry would reload the renderer: cancel it silently.
        details.preventDefault()
        return
      }
      details.preventDefault()
      if (policy.isAGesture) handOver(details.url)
    }

  // One `on` call per event: Electron types it as one overload per name. A test holds these to
  // `GUARDED_NAVIGATION_EVENTS`.
  contents.on(
    'will-navigate',
    refuse({ ourDocumentIsALoad: false, isAGesture: true, framesAPdf: false }),
  )
  contents.on(
    'will-redirect',
    refuse({ ourDocumentIsALoad: true, isAGesture: false, framesAPdf: false }),
  )
  contents.on(
    'will-frame-navigate',
    refuse({ ourDocumentIsALoad: false, isAGesture: true, framesAPdf: true }),
  )

  contents.setWindowOpenHandler(({ url }) => {
    // Denied for every URL, the app's own included: a second window would be a second preload.
    handOver(url)
    return { action: 'deny' }
  })

  keepWebsitesApart(contents)
}

/**
 * The events after which this window's renderer no longer holds its sessions.
 *
 * `did-navigate` fires only when the window's own document commits; a PDF's frames raise
 * `did-frame-navigate`. `did-start-loading` and `did-start-navigation` also fire for navigations
 * the guard above refuses, so releasing on them would end every conversation on one blocked link. A
 * renderer that crashes raises only `render-process-gone`.
 *
 * Kept beside {@link installNavigationGuard}: the release is only right relative to what the guard
 * refuses.
 */
export function installSessionRelease(
  contents: WebContents,
  release: () => void,
  /**
   * For a crashed page and a closed window: lets the running conversations go on, for the window
   * that comes back or for the quit that follows.
   */
  letGo: () => void = release,
): void {
  contents.on('did-navigate', release)
  contents.on('render-process-gone', letGo)
  // A Mac app stays open with no window and a Dock click opens a new one, so closing it does not
  // stop its turns. Elsewhere closing the last window quits: the quit records what is still open
  // and closes it, so nothing may be closed before it.
  contents.on('destroyed', letGo)
}
