import fs from 'node:fs'
import path from 'node:path'
import type { Page } from 'playwright-core'
import { afterEach, expect, it, vi } from 'vitest'
import { harness } from './fakes.js'
import { browserFixture, resetSharedBrowserFixture, until } from './shared-browser-fixture.js'

const made: ReturnType<typeof harness>[] = []
afterEach(async () => {
  for (const h of made.splice(0)) {
    await Promise.all([...h.browser.states.keys()].map((p) => h.browser.close(p)))
    for (const d of [h.home, path.dirname(h.downloads), h.uploadRoot])
      fs.rmSync(d, { recursive: true, force: true })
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
