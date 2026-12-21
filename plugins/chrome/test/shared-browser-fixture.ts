import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { BrowserContext, Page } from 'playwright-core'
import { expect, vi } from 'vitest'
import { ChromeBrowser } from '../src/browser/chromeBrowser.js'
import { removeTempHomes } from '../../shared/test/remove-temp-home.js'

/** Fictional ChromeBrowser fixtures shared by the shared-browser tests; each file clears them in afterEach. */
const homes: string[] = []
export const cleanup: Array<() => void | Promise<void>> = []
/** Register with afterEach in each file that uses these fixtures. */
export async function resetSharedBrowserFixture() {
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  for (const close of cleanup.splice(0).reverse()) await close()
  await removeTempHomes(homes.splice(0))
}
export function home() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fictional-shared-browser-'))
  homes.push(dir)
  return dir
}
export function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}
export async function until(predicate: () => boolean) {
  for (let n = 0; n < 50 && !predicate(); n++) await Promise.resolve()
  expect(predicate()).toBe(true)
}
export class Context extends EventEmitter {
  closed = false
  driver = new EventEmitter() as EventEmitter & { newBrowserCDPSession?: unknown }
  constructor() {
    super()
    this.driver.newBrowserCDPSession = async () => ({ on() {}, send: async () => ({}) })
  }
  pages(): Page[] {
    return []
  }
  browser() {
    return this.driver
  }
  async close() {
    this.closed = true
    this.emit('close')
  }
}
export function browserFixture(
  overrides: Partial<ConstructorParameters<typeof ChromeBrowser>[0]> = {},
) {
  const dir = home()
  fs.mkdirSync(path.join(dir, 'fern'))
  const context = new Context()
  const release = vi.fn(() => true)
  const acquire = vi.fn(() => ({ release }))
  const launch = vi.fn(async () => context as unknown as BrowserContext)
  const browser = new ChromeBrowser({
    dirOf: () => path.join(dir, 'fern'),
    downloadsRoot: path.join(dir, 'downloads'),
    acquireLease: acquire,
    authorization: () => 'permission-1',
    lockHeld: async () => false,
    launchContext: launch,
    killChrome: vi.fn(async () => {}),
    ...overrides,
  })
  return { browser, acquire, release, launch, context }
}
