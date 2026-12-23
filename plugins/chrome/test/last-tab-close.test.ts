import type { BrowserContext, Page } from 'playwright-core'
import { afterEach, expect, it, vi } from 'vitest'
import * as chromeLiveness from '../src/profiles/chromeLiveness.js'
import { harness, removeHarness } from './fakes.js'
import {
  browserFixture,
  Context,
  resetSharedBrowserFixture,
  until,
} from './shared-browser-fixture.js'

const made: ReturnType<typeof harness>[] = []
afterEach(async () => {
  for (const h of made.splice(0)) {
    await Promise.all([...h.browser.states.keys()].map((p) => h.browser.close(p)))
    await removeHarness(h)
  }
  await resetSharedBrowserFixture()
})
function setup() {
  const h = harness()
  made.push(h)
  h.profile('fern', { enabled: true })
  h.profile('willow', { enabled: true })
  return h
}
const open = async (h: ReturnType<typeof harness>, profile: string) =>
  ((await h.call('open_tab', { profile, url: 'about:blank' })).json as { tabId: string }).tabId

it("closes a profile's Chrome when an agent closes its last tab, and only then", async () => {
  const h = setup()
  const requested = vi.spyOn(h.browser, 'requestClose')
  const first = await open(h, 'fern')
  const second = await open(h, 'fern')
  await open(h, 'willow')
  await h.call('close_tab', { tabId: first })
  expect(requested).not.toHaveBeenCalled()
  expect(h.browser.state('fern')).not.toBeNull()
  await h.call('close_tab', { tabId: second })
  expect(requested).toHaveBeenCalledExactlyOnceWith('fern', expect.any(AbortSignal), true)
  await until(() => h.browser.state('fern') === null)
  expect(h.browser.state('willow')).not.toBeNull()
})

it('keeps Chrome when a tab appears before the close runs', async () => {
  const f = browserFixture()
  const send = vi.fn(async () => ({}))
  await f.browser.ensure('fern')
  Object.assign(f.context.driver, {
    isConnected: () => true,
    newBrowserCDPSession: async () => ({ send, detach: async () => {} }),
  })
  const pages: Page[] = [{} as Page]
  vi.spyOn(f.context, 'pages').mockImplementation(() => pages)
  await f.browser.requestClose('fern', new AbortController().signal, true)
  await f.browser.exclusive('fern', async () => {})
  expect(send).not.toHaveBeenCalledWith('Browser.close')
  expect(f.browser.closeStatus('fern')).toBeUndefined()

  pages.length = 0
  await f.browser.requestClose('fern', new AbortController().signal, true)
  await until(() => send.mock.calls.some(([command]) => command === 'Browser.close'))
})

/** Chrome never answers a call on a side session once it is going, and Playwright never ends it. */
function silentSession(context: Context, answers: () => boolean) {
  const send = vi.fn(async (command: string) =>
    command === 'Browser.setDownloadBehavior' && !answers() ? new Promise(() => {}) : {},
  )
  context.driver.newBrowserCDPSession = async () => ({ on() {}, send, detach: async () => {} })
  return () => send.mock.calls.filter(([command]) => command === 'Browser.setDownloadBehavior')
}

it('opens Chrome again for a call that came while the last one was closing', async () => {
  const f = browserFixture()
  let closing = false
  const settings = silentSession(f.context, () => !closing)
  f.launch
    .mockResolvedValueOnce(f.context as unknown as BrowserContext)
    .mockResolvedValueOnce(new Context() as unknown as BrowserContext)
  const first = await f.browser.ensure('fern')
  closing = true
  const opening = f.browser.agentCall(['fern'], () => f.browser.ensure('fern'))
  await until(() => settings().length === 2)
  f.context.emit('close')
  expect((await opening).generation).toBeGreaterThan(first.generation)
  expect(f.launch).toHaveBeenCalledTimes(2)
})

it('ends a start whose Chrome goes away before it takes its first setting', async () => {
  const f = browserFixture()
  const settings = silentSession(f.context, () => false)
  const opening = f.browser.ensure('fern')
  const refused = expect(opening).rejects.toThrow('Chrome closed')
  await until(() => settings().length === 1)
  f.context.emit('close')
  await refused
})

it('looks again for a Chrome that took too long to end, and opens a new one once it has', async () => {
  const f = browserFixture({ closeMs: 40 })
  Object.assign(f.context.driver, { isConnected: () => false })
  const inspect = vi.spyOn(chromeLiveness, 'inspectChrome').mockReturnValue('live')
  vi.spyOn(chromeLiveness, 'readChromeProcessList').mockResolvedValue('fictional listing')
  f.launch
    .mockResolvedValueOnce(f.context as unknown as BrowserContext)
    .mockResolvedValueOnce(new Context() as unknown as BrowserContext)
  await f.browser.ensure('fern')
  await f.browser.requestClose('fern', new AbortController().signal, true)
  await vi.waitFor(() => expect(f.browser.closeStatus('fern')).toBe('unconfirmed'))
  await expect(f.browser.ensure('fern')).rejects.toThrow('Chrome hasn’t closed. Try again.')
  await vi.waitFor(() => expect(f.browser.closeStatus('fern')).toBe('unconfirmed'))
  expect(f.launch).toHaveBeenCalledOnce()

  inspect.mockReturnValue('ended')
  expect((await f.browser.ensure('fern')).generation).toBe(2)
  expect(f.launch).toHaveBeenCalledTimes(2)
})

it('opens Chrome again at once when the last one goes away before it answers the close', async () => {
  const f = browserFixture({ closeMs: 40 })
  vi.spyOn(chromeLiveness, 'inspectChrome').mockReturnValue('ended')
  vi.spyOn(chromeLiveness, 'readChromeProcessList').mockResolvedValue('fictional listing')
  f.launch
    .mockResolvedValueOnce(f.context as unknown as BrowserContext)
    .mockResolvedValueOnce(new Context() as unknown as BrowserContext)
  await f.browser.ensure('fern')
  let connected = true
  const send = vi.fn(() => {
    connected = false
    f.context.emit('close')
    f.context.driver.emit('disconnected')
    return new Promise(() => {})
  })
  Object.assign(f.context.driver, {
    isConnected: () => connected,
    newBrowserCDPSession: async () => ({ send, detach: async () => {} }),
  })
  await f.browser.requestClose('fern', new AbortController().signal, true)
  expect((await f.browser.ensure('fern')).generation).toBe(2)
  expect(send).toHaveBeenCalledExactlyOnceWith('Browser.close')
})
