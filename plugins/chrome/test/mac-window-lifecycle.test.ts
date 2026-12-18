import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { BrowserContext } from 'playwright-core'
import { afterEach, expect, it, vi } from 'vitest'
import { ChromeBrowser } from '../src/browser/chromeBrowser.js'
import { silentLogger } from '../src/logger.js'
import { createProfileOpener } from '../src/openWindow.js'
import type { ChromiumLaunchOptions } from '../src/shared/browser/browser-launch.js'
import { harness } from './fakes.js'

const cleanup: Array<() => void | Promise<void>> = []
afterEach(async () => {
  vi.unstubAllGlobals()
  for (const close of cleanup.splice(0).reverse()) await close()
})

function platform(value: string) {
  vi.stubGlobal('process', Object.create(process, { platform: { value } }))
}

it.each([
  ['darwin', 'about:blank'],
  ['win32', '--no-startup-window'],
  ['linux', '--no-startup-window'],
])('uses the correct first window argument on %s', async (system, expected) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fictional-first-window-'))
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const driver = Object.assign(new EventEmitter(), {
    newBrowserCDPSession: async () => ({ on() {}, send: async () => ({}) }),
  })
  const context = Object.assign(new EventEmitter(), {
    pages: () => [],
    browser: () => driver,
    async close() {
      context.emit('close')
    },
  })
  const launch = vi.fn<(options: ChromiumLaunchOptions) => Promise<BrowserContext>>(
    async () => context as unknown as BrowserContext,
  )
  const browser = new ChromeBrowser({
    dirOf: () => dir,
    lockHeld: async () => false,
    launchContext: launch,
  })
  cleanup.push(() => browser.closeAll())
  platform(system)
  await browser.ensure('fern')
  const { args } = launch.mock.calls[0][0]
  expect(args?.at(-1)).toBe(expected)
  // One --disable-features switch, as Chrome reads only one. On macOS it also stops Chrome
  // cloning its app into the temp folder at each launch, a 2 GB copy a forced stop leaves behind.
  const disabled = args?.filter((arg) => arg.startsWith('--disable-features='))
  expect(disabled).toEqual(
    system === 'darwin'
      ? ['--disable-features=DestroyProfileOnBrowserClose,MacAppCodeSignClone']
      : [],
  )
})

it.each(['Open window', 'show_tab'])('keeps the macOS profile after closing %s', async (entry) => {
  const h = harness()
  cleanup.push(() => {
    for (const dir of [h.home, path.dirname(h.downloads), h.uploadRoot])
      fs.rmSync(dir, { recursive: true, force: true })
  })
  h.profile('fern')
  platform('darwin')
  if (entry === 'Open window') {
    const opener = createProfileOpener({
      browser: h.browser,
      logger: silentLogger,
      startUrl: 'about:blank',
    })
    await opener.open('fern')
  } else {
    const opened = await h.call('open_tab', { profile: 'fern', url: 'about:blank' })
    await h.call('show_tab', { tabId: (opened.json as { tabId: string }).tabId })
  }
  await h.browser.pages.get('fern')![0].close()
  h.browser.endWindow('fern')
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(h.browser.closes).toEqual([])
  await h.call('open_tab', { profile: 'fern', url: 'about:blank' })
  expect(h.browser.launches).toEqual([{ profile: 'fern' }])
})
