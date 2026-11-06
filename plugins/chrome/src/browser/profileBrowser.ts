import type { Page, Download } from 'playwright-core'
import type { HelperState } from './brocrewHelper.js'
export type BrowserMode = 'headless' | 'visible'
export interface ProfileBrowser {
  /** One admitted agent call; private routing covers its entire lifetime. */
  agentCall?<T>(profiles: readonly string[], fn: () => Promise<T>): Promise<T>
  privateDownloadsActive?(profile: string): boolean
  downloadIsPrivate?(profile: string, download: Download): Promise<boolean>
  downloadFileIsPrivate?(profile: string, file: string): boolean
  deletePrivateDownload?(profile: string, download: Download): Promise<void>
  cancelPrivateDownload?(profile: string, download: Download): Promise<void>
  ensure(
    profile: string,
    mode: BrowserMode,
  ): Promise<{
    generation: number
  }>
  close(profile: string): Promise<void>
  removeWhenIdle(profile: string, remove: () => void): Promise<void>
  state(profile: string): {
    mode: BrowserMode
    generation: number
    /** The BroCrew helper in this browser; absent when this browser has none. */
    helper?: HelperState
  } | null
  newPage(
    profile: string,
    opts: {
      newWindow: boolean
      windowOf?: Page
      onNote?: (note: string) => void
    },
  ): Promise<Page>
  windowId(profile: string, page: Page): Promise<number>
  /** The person turned the BroCrew helper on in the Chrome panel. */
  turnHelperOn(profile: string): Promise<void>
  usePage(profile: string, page: Page): Promise<void>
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
  ): Promise<T>
  touch(profile: string): void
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
