import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, it, vi } from 'vitest'
import { GAP_LINES, blockedLine, siteOf, type BlockGap } from '../src/blockedSites.js'
import { fenceBrowserHandles } from '../src/browser/profileBrowser.js'
import { TabRegistry } from '../src/tabs.js'
import { FakePage, harnessWithTab, removeHarness } from './fakes.js'
import type { Page } from 'playwright-core'

const LINE =
  'blocked.example is blocked in BroCrew’s Chrome. The page wasn’t opened. Don’t try another way; tell the person if you need this site.'
const endings: Array<() => unknown> = []
afterEach(async () => {
  for (const end of endings.splice(0)) await end()
})
async function open(gap?: BlockGap) {
  const made = await harnessWithTab()
  made.h.store.blockedSites = () => ['blocked.example']
  Object.assign(made.h.browser, { blockSites: async () => gap })
  endings.push(() => removeHarness(made.h))
  return made
}

it.each([
  ['blocked.example', 'blocked.example'],
  ['  HTTPS://www.Blocked.Example:8443/a?b#c ', 'blocked.example'],
  ['mail.blocked.example.', 'mail.blocked.example'],
  ['www.example', 'www.example'],
  ['müller.example', 'xn--mller-kva.example'],
  ['my mail', undefined],
  ['example', undefined],
  ['', undefined],
])('reads %j as the site %j', (typed, site) => expect(siteOf(typed)).toBe(site))

it.each([
  ['https://blocked.example/a', true],
  ['http://mail.blocked.example./a', true],
  ['https://notblocked.example/', false],
  ['https://blocked.example.other.example/', false],
  ['file:///blocked.example', false],
  ['about:blank', false],
])('%s is on the list: %s', (address, listed) =>
  expect(blockedLine(['blocked.example'], address)).toBe(listed ? LINE : undefined),
)

it('refuses a listed address before anything is asked for', async () => {
  const { h, tabId, page } = await open()
  const url = 'https://mail.blocked.example/a'
  const asked = page.gotos.length
  expect(await h.callError('open_tab', { profile: 'p', url })).toContain(LINE)
  expect(await h.callError('navigate', { tabId, url })).toContain(LINE)
  expect(await h.callError('download', { tabId, url })).toContain(LINE)
  expect(await h.callError('download_url', { tabId, url })).toContain(LINE)
  expect(page.gotos).toHaveLength(asked)
  expect(h.browser.pages.get('p')).toHaveLength(1)
})

it('says which site stopped a page on its way there, and says it once', async () => {
  const { h, tabId, page } = await open()
  const stopped = {
    url: () => 'https://blocked.example/end',
    isNavigationRequest: () => true,
    frame: () => page.mainFrame(),
    failure: () => ({ errorText: 'net::ERR_BLOCKED_BY_CLIENT' }),
  }
  vi.spyOn(page, 'goto').mockImplementationOnce(async () => {
    setTimeout(() => page.emit('requestfailed', stopped), 20)
    throw new Error('page.goto: net::ERR_BLOCKED_BY_CLIENT at https://safe.example/go')
  })
  expect(await h.callError('navigate', { tabId, url: 'https://safe.example/go' })).toBe(LINE)
  // A click answers before the page it leads to is stopped: the next call says it.
  page.emit('requestfailed', stopped)
  expect((await h.call('navigate', { tabId, url: 'https://safe.example/' })).json).toMatchObject({
    notes: [LINE],
  })
  // Another extension's block is not the person's list.
  page.emit('requestfailed', { ...stopped, url: () => 'https://advert.example/' })
  expect(
    (await h.call('navigate', { tabId, url: 'https://safe.example/' })).json,
  ).not.toHaveProperty('notes')
})

it('knows its own stopped page through the guard shared profiles put around it, not a frame in it', () => {
  const page = new FakePage()
  const guarded = fenceBrowserHandles(page as unknown as Page, () => undefined)
  const tab = new TabRegistry().add('p', 1, guarded)
  const stop = (address: string, frame: unknown) =>
    page.emit('requestfailed', {
      url: () => address,
      isNavigationRequest: () => true,
      frame: () => frame,
      failure: () => ({ errorText: 'net::ERR_BLOCKED_BY_CLIENT' }),
    })
  stop('https://blocked.example/frame', {})
  expect(tab.refusedUrl).toBeUndefined()
  stop('https://blocked.example/end', page.mainFrame())
  expect(tab.refusedUrl).toBe('https://blocked.example/end')
})

it('does not follow a download into a listed site', async () => {
  const { h, tabId } = await open()
  let reached = 0
  const site = createServer((request, response) => {
    if (request.url === '/end') reached++
    response.writeHead(302, { location: `http://blocked.example:${port}/end` }).end()
  })
  await new Promise<void>((ready) => site.listen(0, '127.0.0.1', ready))
  const { port } = site.address() as AddressInfo
  endings.push(() => site.close())
  expect(await h.callError('download_url', { tabId, url: `http://127.0.0.1:${port}/a` })).toBe(LINE)
  expect(reached).toBe(0)
})

it.each(['extensions-off', 'off', 'unavailable'] as const)(
  'keeps agents out where the list cannot be held (%s), but lets them close their tab',
  async (gap) => {
    const { h, tabId, page } = await open(gap)
    const asked = page.gotos.length
    const url = 'https://safe.example/'
    expect(await h.callError('open_tab', { profile: 'p', url })).toBe(GAP_LINES[gap])
    expect(await h.callError('navigate', { tabId, url })).toBe(GAP_LINES[gap])
    expect(page.gotos).toHaveLength(asked)
    expect(h.browser.pages.get('p')).toHaveLength(1)
    await h.call('close_tab', { tabId })
    expect(h.browser.launches, 'no Chrome was started for the refused call').toHaveLength(1)
  },
)

it('starts Chrome anew after a change in Settings instead of asking the old one for its helper', async () => {
  const { h } = await open()
  const ensure = h.browser.ensure.bind(h.browser)
  let old = true
  Object.assign(h.browser, {
    blockSites: async () => (old ? 'unavailable' : undefined),
    ensure: (profile: string) => ((old = false), ensure(profile)),
  })
  await h.call('open_tab', { profile: 'p', url: 'https://safe.example/' })
  expect(h.browser.pages.get('p')).toHaveLength(2)
})

it('shows agents the list, and gives them no way to change it', async () => {
  const { h } = await open()
  h.store.setFlags('p', { allowSettings: true })
  expect((await h.call('get_settings', { profile: 'p' })).json).toMatchObject({
    blockedSites: ['blocked.example'],
  })
  await expect(
    h.call('set_setting', { profile: 'p', key: 'blockedSites', value: '' }),
  ).rejects.toThrow()
})
