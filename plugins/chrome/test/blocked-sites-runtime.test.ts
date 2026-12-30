import fs from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserContext, Page } from 'playwright-core'
import { afterEach, expect, it } from 'vitest'
import { ChromeBrowser } from '../src/browser/chromeBrowser.js'
import { HELPER_ID } from '../src/extensions.js'
import { createLogger } from '../src/logger.js'
import { launchArgs } from '../src/browser/launchArgs.js'
import { createProfileOpener } from '../src/openWindow.js'
import { launchPersistentChromium } from '../src/shared/browser/browser-launch.js'
import { removeTempHomes } from '../../shared/test/remove-temp-home.js'

// Opt-in, as helper-runtime.test.ts: a real Chromium, headless, on made-up sites of this machine.
const executable = process.env.BROCREW_CHROME_HELPER_RUNTIME_EXECUTABLE
const endings: Array<() => unknown> = []
afterEach(async () => {
  for (const end of endings.splice(0).reverse()) await end()
})
/** Sites that keep a worker answering every page by itself, once /visit was opened. */
async function sites() {
  let asked: string[] = []
  const server = createServer((request, response) => {
    const host = request.headers.host!.split(':')[0]!
    asked.push(`${host}${request.url}`)
    if (request.url === '/worker.js')
      return void response
        .writeHead(200, { 'content-type': 'text/javascript' })
        .end(
          "addEventListener('fetch', (e) => e.request.mode === 'navigate' && e.respondWith(new Response('<title>kept</title>', { headers: { 'content-type': 'text/html' } })))",
        )
    if (request.url === '/go')
      return void response.writeHead(302, { location: at('blocked', '/end') }).end()
    if (request.url === '/visit') response.setHeader('set-cookie', 'who=fern; Max-Age=86400')
    response
      .writeHead(200, { 'content-type': 'text/html' })
      .end(
        `<title>${host}</title><a id="link" href="${at('blocked', '/link')}">link</a><a id="tab" target="_blank" rel="noopener" href="${at('blocked', '/tab')}">tab</a>`,
      )
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  const { port } = server.address() as AddressInfo
  const at = (name: string, page = '/') => `http://${name}.localhost:${port}${page}`
  endings.push(
    () => server.close(),
    () => server.closeAllConnections(),
  )
  return {
    at,
    reached: () => asked.filter((one) => /(^|\.)blocked\./.test(one)),
    forget: () => (asked = []),
  }
}
async function open(profile: string, before?: (dir: string) => Promise<void>) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fictional blocked sites '))
  fs.mkdirSync(path.join(home, profile))
  await before?.(path.join(home, profile))
  let list: string[] = []
  let context: BrowserContext
  const lines: string[] = []
  const browser = new ChromeBrowser({
    dirOf: (name) => path.join(home, name),
    logger: createLogger('blocked-sites-runtime', (line) => lines.push(line)),
    browser: { channel: 'chromium', executablePath: executable! },
    extensionsFor: () => true,
    blockedSites: () => list,
    helperSource: fileURLToPath(new URL('../helper/', import.meta.url)),
    noTestType: true,
    ...(process.env.BROCREW_CHROME_HELPER_RUNTIME_NO_SANDBOX === '1' ? { noSandbox: true } : {}),
    launchContext: async (opts) =>
      (context = await launchPersistentChromium({
        ...opts,
        args: [...(opts.args ?? []), '--headless'],
      })),
  })
  endings.push(
    () => removeTempHomes([home]),
    () => browser.closeAll(),
  )
  await browser.ensure(profile)
  const page = await browser.newPage(profile, { newWindow: true })
  const block = async (...next: string[]) => {
    list = next
    expect(await browser.blockSites(profile), lines.join('\n')).toBeUndefined()
  }
  return {
    browser,
    page,
    block,
    setList: (next: string[]) => (list = next),
    context: () => context,
    dir: path.join(home, profile),
  }
}
const visit = async (page: Page, address: string) => {
  await page.goto(address)
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/worker.js')
    await navigator.serviceWorker.ready
  })
}
/** Every way a page can come to a site, each from a page that is allowed; answers what it showed. */
async function ways(page: Page, at: (name: string, page?: string) => string) {
  const safe = at('safe')
  const titles: string[] = []
  // Chrome shows its own page a moment after it refused one.
  const shown = async (one = page) => {
    await one.waitForTimeout(300)
    titles.push(await one.title())
  }
  const go = async (address: string) => {
    await page.goto(address).catch(() => undefined)
    await shown()
  }
  await go(at('blocked', '/address'))
  await go(at('mail.blocked', '/address'))
  await go(at('safe', '/go'))
  await page.goto(safe)
  await page.click('#link')
  await shown()
  await page.goto(safe)
  const [tab] = await Promise.all([page.context().waitForEvent('page'), page.click('#tab')])
  await shown(tab)
  await tab.close()
  await page.goto(safe)
  for (const [tag, field] of [
    ['iframe', 'src'],
    ['object', 'data'],
    ['embed', 'src'],
  ] as const) {
    await page.evaluate(
      ([tag, field, address]) => {
        const inside = document.createElement(tag)
        inside.setAttribute(field, address)
        if (tag !== 'iframe') inside.setAttribute('type', 'text/html')
        document.body.append(inside)
      },
      [tag, field, at('blocked', `/${tag}`)] as const,
    )
    await page.waitForTimeout(300)
  }
  for (const frame of page.frames()) titles.push(await frame.title().catch(() => ''))
  return titles
}

it.skipIf(!executable)(
  'keeps listed sites closed in every way, also one that answers without the network, and leaves its sign-in',
  async () => {
    const { at, reached, forget } = await sites()
    const { page, block, browser, context } = await open('fern')
    for (const name of ['blocked', 'mail.blocked', 'other']) await visit(page, at(name, '/visit'))
    await page.goto(at('blocked', '/again'))
    expect(await page.title(), 'before: the site answers by itself').toBe('kept')
    // Chrome asks for a page's icon a moment after the page.
    await page.goto(at('safe'))
    await page.waitForTimeout(500)
    forget()
    await block('blocked.localhost')
    const titles = await ways(page, at)
    expect(reached()).toEqual([])
    expect(titles).not.toContain('kept')
    await page.goto(at('other', '/again'))
    expect(await page.title(), 'other sites keep theirs').toBe('kept')
    expect((await context().cookies(at('blocked'))).map((one) => one.name)).toEqual(['who'])

    // The person turns the helper on afresh: the list is back without an agent's step.
    await browser.turnHelperOn('fern')
    await ways(page, at)
    expect(reached()).toEqual([])

    // The last site goes: it opens again at once, in the same Chrome.
    const before = browser.state('fern')!.generation
    await block()
    await page.goto(at('blocked', '/back'))
    expect(reached()).toContain('blocked.localhost/back')
    expect(browser.state('fern')!.generation).toBe(before)
  },
  60_000,
)
it.skipIf(!executable)(
  'holds while the person switches the helper off and on in Chrome, and says when it is off',
  async () => {
    const { at, reached, forget } = await sites()
    const { page, block, browser, setList } = await open('garden')
    await block('blocked.localhost')
    const extensions = await browser.newPage('garden', { newWindow: true })
    await extensions.goto('chrome://extensions')
    const turn = (on: boolean) =>
      extensions.evaluate(
        ([id, on]) =>
          (
            globalThis as unknown as {
              chrome: { management: { setEnabled(id: string, on: boolean): Promise<void> } }
            }
          ).chrome.management.setEnabled(id, on),
        [HELPER_ID, on] as const,
      )
    await turn(false)
    expect(await browser.blockSites('garden')).toBe('off')
    await turn(true)
    expect(await browser.blockSites('garden')).toBeUndefined()
    forget()
    await ways(page, at)
    expect(reached()).toEqual([])
    await turn(false)
    setList([])
    expect(await browser.blockSites('garden'), 'nothing to block, nothing to miss').toBeUndefined()
  },
  60_000,
)
it.skipIf(!executable)(
  'brings no listed site back when Chrome opens the tabs of the last time',
  async () => {
    const { at, reached, forget } = await sites()
    const { page, block, browser, dir, context } = await open('holly')
    await page.goto(at('blocked', '/before'))
    const other = await browser.newPage('holly', { newWindow: false })
    await other.goto(at('safe', '/before'))
    await block('blocked.localhost')
    await page.waitForTimeout(500)
    await browser.close('holly')
    // As the person does with "Continue where you left off".
    const file = path.join(dir, 'Default', 'Preferences')
    const chosen = JSON.parse(fs.readFileSync(file, 'utf8'))
    chosen.session = { ...chosen.session, restore_on_startup: 1 }
    fs.writeFileSync(file, JSON.stringify(chosen))
    forget()
    // The person presses Open window.
    const logger = createLogger('opener', () => undefined)
    await createProfileOpener({ browser, logger, startUrl: at('safe', '/start') }).open('holly')
    const tabs = context().pages()
    await tabs[0]!.waitForTimeout(3000)
    expect(reached()).toEqual([])
    expect(await Promise.all(tabs.map((one) => one.title()))).toContain('safe.localhost')
  },
  60_000,
)
it.skipIf(!executable)(
  'takes effect at once beside an open page of the site, and in a profile that was closed',
  async () => {
    const { at, reached, forget } = await sites()
    const { page, block, browser, setList, context } = await open('throwaway')
    for (const name of ['blocked', 'mail.blocked']) await visit(page, at(name, '/visit'))
    await page.waitForTimeout(500)
    forget()
    await block('blocked.localhost')
    const second = await browser.newPage('throwaway', { newWindow: false })
    expect(await ways(second, at), 'beside its open page').not.toContain('kept')
    // The open page itself stays, and Chrome may still ask for its icon.
    expect(reached().filter((one) => !one.endsWith('/favicon.ico'))).toEqual([])
    const before = browser.state('throwaway')!.generation
    await block()
    await second.goto(at('blocked', '/visit'))
    expect(await second.title(), 'the list is empty again').toBe('blocked.localhost')
    expect(page.isClosed() || second.isClosed(), 'no tab was closed').toBe(false)
    expect(browser.state('throwaway')!.generation).toBe(before)

    for (const name of ['blocked', 'mail.blocked']) await visit(second, at(name, '/visit'))
    await second.goto(at('safe'))
    await page.close()
    await second.waitForTimeout(500)
    await browser.close('throwaway')
    setList(['blocked.localhost'])
    forget()
    await browser.ensure('throwaway')
    expect(await browser.blockSites('throwaway')).toBeUndefined()
    const next = await browser.newPage('throwaway', { newWindow: false })
    expect(await browser.blockSites('throwaway'), 'as an agent’s next step does').toBeUndefined()
    expect(await ways(next, at), 'listed while it was closed').not.toContain('kept')
    expect(reached()).toEqual([])
    const cookies = await context().cookies([at('blocked'), at('mail.blocked')])
    expect(cookies.map((one) => one.name)).toEqual(['who', 'who'])
    process.stdout.write(`${process.platform} ${process.arch}, ${context().browser()!.version()}\n`)
  },
  60_000,
)
/** The profile as an earlier plugin left it: Chrome has stored the program of a helper that could not block. */
async function withEarlierHelper(dir: string) {
  const folder = path.join(path.dirname(dir), 'earlier')
  fs.cpSync(fileURLToPath(new URL('../helper/', import.meta.url)), folder, { recursive: true })
  const file = path.join(folder, 'manifest.json')
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
  const earlier = { permissions: ['contextMenus'], background: { service_worker: 'worker.js' } }
  fs.writeFileSync(file, JSON.stringify({ ...manifest, ...earlier }))
  const program = 'globalThis.brocrewHelper = { protocol: 1, run: async () => ({ ok: false }) }'
  fs.writeFileSync(path.join(folder, 'worker.js'), program)
  const context = await launchPersistentChromium({
    profileDir: dir,
    channel: 'chromium',
    executablePath: executable!,
    ignoreAllDefaultArgs: true,
    viewport: null,
    args: [
      ...launchArgs({
        profileDir: dir,
        channel: 'chromium',
        sync: false,
        extensions: true,
        noSandbox: process.env.BROCREW_CHROME_HELPER_RUNTIME_NO_SANDBOX === '1',
        noTestType: true,
      }),
      '--headless',
    ],
  })
  const session = await context.browser()!.newBrowserCDPSession()
  await session.send('Extensions.loadUnpacked', { path: folder })
  await context.pages()[0]!.waitForTimeout(1000)
  await context.close()
}
it.skipIf(!executable)(
  'works in a profile that had the helper of an earlier version',
  async () => {
    const { at, reached } = await sites()
    const { page, block } = await open('fern', withEarlierHelper)
    await block('blocked.localhost')
    await ways(page, at)
    expect(reached()).toEqual([])
  },
  60_000,
)
