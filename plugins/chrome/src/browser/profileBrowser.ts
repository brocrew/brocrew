import type { Page, Download } from 'playwright-core'
import type { BlockGap } from '../blockedSites.js'
import type { HelperState } from './brocrewHelper.js'
export interface ProfileBrowser {
  /** One admitted agent call; private routing covers its entire lifetime. */
  agentCall?<T>(profiles: readonly string[], fn: () => Promise<T>, signal?: AbortSignal): Promise<T>
  privateDownloadsActive?(profile: string): boolean
  /** Round trips queued on the profile's download routing, and how long the oldest has waited. */
  downloadPolicyWait?(profile: string): { queued: number; oldestMs?: number }
  downloadIsPrivate?(profile: string, download: Download): Promise<boolean>
  downloadPlacedFile?(
    profile: string,
    download: Download,
  ): { path: string; bytes: number } | undefined
  downloadFileIsPrivate?(profile: string, file: string): boolean
  deletePrivateDownload?(profile: string, download: Download): Promise<void>
  cancelPrivateDownload?(profile: string, download: Download): Promise<void>
  ensure(
    profile: string,
    signal?: AbortSignal,
  ): Promise<{
    generation: number
  }>
  close(profile: string, signal?: AbortSignal): Promise<void>
  requestClose(profile: string, signal: AbortSignal, onlyWithoutTabs?: boolean): Promise<void>
  closeStatus?(profile: string, sharedInUse?: boolean): 'closing' | 'unconfirmed' | undefined
  removeWhenIdle(
    profile: string,
    remove: () => void | Promise<void>,
    signal?: AbortSignal,
  ): Promise<void>
  state(profile: string): {
    generation: number
    /** The BroCrew helper in this browser; absent when this browser has none. */
    helper?: HelperState
    /** Window state on macOS, where Chrome can stay running after the last window closes. */
    windowOpen?: boolean
  } | null
  newPage(
    profile: string,
    opts: {
      newWindow: boolean
      windowOf?: Page
      onNote?: (note: string) => void
      signal?: AbortSignal
    },
  ): Promise<Page>
  knownWindowId?(profile: string, page: Page): number | undefined
  windowId(profile: string, page: Page, signal?: AbortSignal): Promise<number>
  /** The person renamed the profile; a running browser shows the new name. */
  profileRenamed(profile: string): void
  /** Gives a running Chrome the person's blocked sites; answers what keeps this profile from holding them. */
  blockSites?(profile: string, signal?: AbortSignal): Promise<BlockGap | undefined>
  /** The person turned the BroCrew helper on in the Chrome panel. */
  turnHelperOn(profile: string, signal?: AbortSignal): Promise<void>
  usePage(profile: string, page: Page, signal?: AbortSignal): Promise<void>
  onPage(profile: string, cb: (page: Page) => void): () => void
  onClosed(profile: string, cb: (generation: number) => void): () => void
  waitAllPagesClosed(profile: string, timeoutMs: number): Promise<'pages-closed' | 'timeout'>
  exclusive<T>(profile: string, fn: () => Promise<T>): Promise<T>
  dir(profile: string): string
  operate<T>(profile: string, fn: () => Promise<T>): Promise<T>
  /** savedFile identifies the native staging artifact actually copied by fn. */
  captureDownloads<T>(
    profile: string,
    page: Page,
    fn: () => Promise<T>,
    savedFile?: () => string | undefined,
    onprogress?: () => void,
    existing?: { download: Download; signal?: AbortSignal },
    signal?: AbortSignal,
  ): Promise<T>
}
export class BrowserNotFoundError extends Error {
  constructor() {
    super('Install Google Chrome, then try again.')
    this.name = 'BrowserNotFoundError'
  }
}
export const BROWSER_MISSING =
  /distribution '[^']*' is not found|executable doesn't exist|browser executable not found|failed to launch.*ENOENT|spawn .* ENOENT/i
export class ProfileInUseError extends Error {
  constructor() {
    super('profile is open in another Chrome')
    this.name = 'ProfileInUseError'
  }
}

const browserHandleOriginals = new WeakMap<object, object>()
export function unwrapBrowserHandle<T extends object>(handle: T): T {
  return (browserHandleOriginals.get(handle) ?? handle) as T
}

/** Keeps internal window/CDP continuations on the admitted browser generation. */
/** `observe` checks before each event is delivered; it defaults to `check`. */
export function fenceBrowserHandles<T extends object>(
  root: T,
  check: () => void,
  observe: () => void = check,
): T {
  const proxies = new WeakMap<object, object>()
  const originals = new WeakMap<object, object>()
  const events = new Set(['on', 'once', 'off', 'removeListener'])
  const reads = new Set(['isClosed', 'url', 'context', 'pages', 'browser', 'isConnected'])
  const unwrap = (value: unknown): unknown => {
    if (!value || typeof value !== 'object') return value
    return originals.get(value) ?? value
  }
  const wrap = (value: unknown): unknown => {
    if (!value || typeof value !== 'object' || Buffer.isBuffer(value)) return value
    if (Array.isArray(value)) return value.map(wrap)
    if (
      Object.getPrototypeOf(value) === Object.prototype &&
      !Object.values(value).some((v) => typeof v === 'function')
    )
      return value
    const known = proxies.get(value)
    if (known) return known
    const listeners = new Map<
      string,
      WeakMap<(...args: unknown[]) => unknown, (...args: unknown[]) => unknown>
    >()
    const proxy = new Proxy(value, {
      get(target, prop) {
        const field = Reflect.get(target, prop, target)
        if (typeof field !== 'function') return wrap(field)
        return (...args: unknown[]) => {
          const event = events.has(String(prop))
          const cleanup = prop === 'detach'
          if (!event && !cleanup && !reads.has(String(prop))) check()
          const params = args.map(unwrap)
          if (event && typeof params[1] === 'function') {
            const callback = params[1] as (...values: unknown[]) => unknown
            const eventName = String(params[0])
            let callbacks = listeners.get(eventName)
            if (!callbacks) listeners.set(eventName, (callbacks = new WeakMap()))
            let listener = callbacks.get(callback)
            if (!listener) {
              listener = (...values) => {
                // Close observers must drain even after revocation. Other observations are stale.
                if (eventName !== 'close' && eventName !== 'disconnected') {
                  try {
                    observe()
                  } catch {
                    return
                  }
                }
                try {
                  return callback(
                    ...(eventName === 'page' || eventName === 'framenavigated'
                      ? values.map(wrap)
                      : values),
                  )
                } catch (error) {
                  // A listener that touches a revoked handle drops its event, as before.
                  try {
                    check()
                  } catch {
                    return
                  }
                  throw error
                }
              }
              callbacks.set(callback, listener)
            }
            params[1] = listener
          }
          const result = Reflect.apply(field, target, params)
          if (event) return proxy
          if (
            result &&
            typeof result === 'object' &&
            'then' in result &&
            typeof result.then === 'function'
          )
            return Promise.resolve(result).then((out: unknown) => {
              if (!cleanup) check()
              return wrap(out)
            })
          return wrap(result)
        }
      },
    })
    proxies.set(value, proxy)
    originals.set(proxy, value)
    browserHandleOriginals.set(proxy, value)
    return proxy
  }
  return wrap(root) as T
}
