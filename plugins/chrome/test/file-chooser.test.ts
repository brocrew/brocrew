import fs from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { ChromeBrowser } from '../src/browser/chromeBrowser.js'
import { createProfileStore } from '../src/profiles/store.js'
import { browserEnvironment } from '../src/shared/browser/browser-environment.js'
import { createKeyedSerializer } from '../src/shared/browser/browser-lease.js'
import { TabRegistry } from '../src/tabs.js'
import { createAgentChromeTools } from '../src/tools/index.js'
import { createWindowTasks } from '../src/windows.js'
import { removeTempHome } from '../../shared/test/remove-temp-home.js'

let home: string
let browser: ChromeBrowser
let tabs: TabRegistry
let tools: ReturnType<typeof createAgentChromeTools>

async function call(name: string, args: Record<string, unknown>) {
  const result = await tools.find((t) => t.definition.name === name)!.execute(args, {})
  return result.content.find((item) => item.type === 'text')!.text
}

function fixture(name: string, content: string) {
  const file = path.join(home, name)
  fs.writeFileSync(file, content)
  return file
}

async function openFixture() {
  const file = fixture(
    'chooser.html',
    `<!doctype html>
    <button onclick="document.querySelector('#picker').click()">Add document</button>
    <input id="picker" type="file" hidden oncancel="document.body.dataset.chooserCanceled = 'yes'">
    <input id="direct" type="file" aria-label="Direct upload">
    <ul aria-label="Documents"></ul>
    <a href="chooser.html" target="_blank">Open upload popup</a>
    <script>
      for (const input of document.querySelectorAll('input')) {
        input.addEventListener('change', () => {
          for (const file of input.files) {
            const item = document.createElement('li')
            item.textContent = file.name
            document.querySelector('ul').append(item)
          }
          input.value = ''
        })
      }
    </script>`,
  )
  const { tabId } = JSON.parse(await call('open_tab', { profile: 'chooser', url: file }))
  await call('wait_for', { tabId, loadState: 'domcontentloaded', text: 'Add document' })
  return tabId as string
}

async function uploadControl(tabId: string) {
  const snapshot = await call('snapshot', { tabId })
  const ref = /button "Add document" \[ref=(\w+)\]/.exec(snapshot)?.[1]
  expect(ref, snapshot).toBeDefined()
  return ref!
}

/**
 * For a page's onclick: asks for a file once the test sets `go`, so surely after the agent's click has
 * been answered. A timer in the page came too early on a busy machine; the click's own answer then
 * says what a note would have said.
 */
const whenTold = (ask: string) =>
  `const t = setInterval(() => { if (window.go) { clearInterval(t); ${ask} } }, 20)`

const HEADLESS_CHROME = {
  channel: 'chrome',
  headless: true,
  // Let Chrome resolve the Windows account paths when checking the disposable profile.
  ...(process.platform === 'win32' ? { env: browserEnvironment() } : {}),
}

// A machine's first Chrome start reads the whole program from disk: up to 26 s measured on hosted
// Linux, against 0.4 s for every later one. Two runs timed out while opening the page, most likely
// in it. Wait for that start here, so each test's limit covers what the plugin does, and always say
// how long it took. A Chrome that never starts still fails, at Playwright's launch limit (180 s)
// with its output. It opens a page before it closes: on hosted Windows, closing a Chrome that has only
// just started can leave child processes that the close then waits for (1 in 334 tries; none in 335
// with a page).
beforeAll(async () => {
  const startedAt = Date.now()
  const first = await chromium.launch(HEADLESS_CHROME).finally(() => {
    console.log(`The first Chrome start took ${Date.now() - startedAt} ms.`)
  })
  await first.newPage()
  await first.close()
}, 220_000)

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'brocrew-file-chooser-'))
  const store = createProfileStore({ home })
  store.create('chooser', 'panel')
  store.setFlags('chooser', { enabled: true })
  browser = new ChromeBrowser({
    dirOf: store.dirOf,
    launchContext: ({ profileDir }) =>
      chromium.launchPersistentContext(profileDir, HEADLESS_CHROME),
  })
  tabs = new TabRegistry()
  tools = createAgentChromeTools({
    store,
    browser,
    tabs,
    windows: createWindowTasks({ browser }),
    serializer: createKeyedSerializer(),
    downloadsRoot: path.join(home, 'downloads'),
    guard: () => ({ roots: [home], hostHome: '', mount: '', maxBytes: 1024 }),
  })
})

afterEach(async () => {
  await browser.closeAll()
  await removeTempHome(home)
})

it('uploads three documents in order through the custom control and still accepts a file input', async ({
  onTestFailed,
}) => {
  let phase = 'open the fixture'
  onTestFailed(() => {
    console.error(`File chooser regression failed while trying to ${phase}.`)
  })
  const tabId = await openFixture()
  phase = 'read the custom upload ref'
  const ref = await uploadControl(tabId)
  for (const name of ['one.txt', 'two.txt', 'three.txt']) {
    phase = `upload ${name} through the custom control`
    const paths = [fixture(name, name)]
    expect(JSON.parse(await call('upload_file', { tabId, ref, paths }))).toEqual({
      ok: true,
      files: 1,
    })
  }
  phase = 'check the three uploaded documents'
  const names = await call('evaluate', {
    tabId,
    expression: 'Array.from(document.querySelectorAll("li"), item => item.textContent)',
  })
  expect(JSON.parse(names)).toEqual(['one.txt', 'two.txt', 'three.txt'])
  phase = 'read the direct file input ref'
  const snapshot = await call('snapshot', { tabId })
  const directRef = /button "Direct upload" \[ref=(\w+)\]/.exec(snapshot)?.[1]
  expect(directRef, snapshot).toBeDefined()
  phase = 'upload through the direct file input'
  const paths = [fixture('direct.txt', 'direct')]
  expect(JSON.parse(await call('upload_file', { tabId, ref: directRef, paths }))).toEqual({
    ok: true,
    files: 1,
  })
  phase = 'check the direct upload'
  expect(await call('snapshot', { tabId })).toContain('direct.txt')
}, 30_000)

it('still saves a file fetched by its address when its profile is closed meanwhile', async () => {
  let started!: () => void
  const halfSent = new Promise<void>((sent) => (started = sent))
  let finish!: () => void
  const site = createServer((_request, response) => {
    response.write('first half, ')
    finish = () => response.end('second half')
    started()
  })
  await new Promise<void>((ready) => site.listen(0, '127.0.0.1', ready))
  try {
    const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/both.txt`
    const tabId = await openFixture()
    const saving = call('download_url', { tabId, url })
    await halfSent
    // Closing doesn't wait for the rest of the file.
    await browser.close('chooser')
    finish()
    expect(fs.readFileSync(JSON.parse(await saving).path, 'utf8')).toBe('first half, second half')
  } finally {
    site.closeAllConnections()
    site.close()
  }
}, 30_000)

it('goes to another address while a page never answers', async () => {
  const silent = createServer(() => {})
  await new Promise<void>((ready) => silent.listen(0, '127.0.0.1', ready))
  try {
    const url = `http://127.0.0.1:${(silent.address() as AddressInfo).port}/`
    const tabId = await openFixture()
    const failure = (name: string, args: Record<string, unknown>) =>
      call(name, { tabId, timeoutMs: 1000, ...args }).then(
        (text) => text,
        (error: Error) => error.message,
      )
    expect(await failure('navigate', { url })).toMatch(/NAVIGATION_FAILED .*Timeout 1000ms/)
    const other = fixture('other.html', '<!doctype html><title>Somewhere else</title>')
    expect(JSON.parse(await call('navigate', { tabId, url: other })).title).toBe('Somewhere else')
    expect(await call('evaluate', { tabId, expression: '1 + 1' })).toBe('2')
    // Everything else still says that the page is the problem, and what helps.
    await failure('navigate', { url })
    expect(await failure('evaluate', { expression: '1' })).toMatch(
      /the page did not answer.*navigate/,
    )
  } finally {
    silent.closeAllConnections()
    silent.close()
  }
}, 30_000)

it('intercepts a chooser opened by a plain click and gives upload instructions', async () => {
  const tabId = await openFixture()
  async function checkNote(id: string) {
    const ref = await uploadControl(id)
    const result = JSON.parse(await call('click', { tabId: id, ref }))
    const after = await call('snapshot', { tabId: id })
    expect(result.notes, after).toEqual([
      expect.stringMatching(
        new RegExp(
          `nothing was chosen.*No system dialog was shown.*upload_file.*${ref}.*paths`,
          'i',
        ),
      ),
    ])
    expect(await call('snapshot', { tabId: id })).not.toContain('listitem')
  }
  await checkNote(tabId)
  const snapshot = await call('snapshot', { tabId })
  const ref = /link "Open upload popup" \[ref=(\w+)\]/.exec(snapshot)?.[1]
  expect(ref, snapshot).toBeDefined()
  await call('click', { tabId, ref })
  await expect
    .poll(async () => JSON.parse(await call('list_tabs', { profile: 'chooser' })))
    .toHaveLength(2)
  const tabs = JSON.parse(await call('list_tabs', { profile: 'chooser' })) as Array<{
    tabId: string
  }>
  const popup = tabs.find((tab) => tab.tabId !== tabId)!.tabId
  await call('wait_for', { tabId: popup, text: 'Add document' })
  await checkNote(popup)
}, 30_000)

it('leaves the native chooser available to a person between agent actions', async () => {
  const tabId = await openFixture()
  const tab = tabs.resolve(tabId, (profile) => browser.state(profile)?.generation ?? null)
  expect(tab.page.listenerCount('filechooser')).toBe(0)

  const ref = await uploadControl(tabId)
  expect(JSON.parse(await call('click', { tabId, ref })).notes).toHaveLength(1)

  // Headless Chrome has no OS dialog, and tells the page "cancel" at once instead. This click
  // bypasses the agent tool, right after it, like a person's press in the window.
  await tab.page.getByRole('button', { name: 'Add document' }).click()
  await tab.page.waitForFunction(() => document.body.dataset.chooserCanceled === 'yes')
  expect(tab.notes).toEqual([])
}, 30_000)

it.each([
  ['the button in a frame, the input in the page', '<input id="f" type="file" hidden>', 'parent.f'],
  ['the button in the page, the input in a frame', '', 'f'],
])(
  'gives a person their dialog right after an agent action: %s',
  async (_name, outer, input) => {
    // Chrome closes the dialog at once without a window, and tells the page "cancel".
    const press = `<button onclick="${input === 'f' ? 'frames[0].f' : input}.click()">Mine</button>`
    const inner = input === 'f' ? '<input id=f type=file>' : press.replaceAll('"', '&quot;')
    const page = fixture(
      'frames.html',
      `<!doctype html><title>Frames</title><button>Agent</button>${outer}${input === 'f' ? press : ''}
    <iframe srcdoc="${inner}" onload="(window.f ?? frames[0].f).oncancel = () => document.title = 'dialog'"></iframe>`,
    )
    const { tabId } = JSON.parse(await call('open_tab', { profile: 'chooser', url: page }))
    await call('wait_for', { tabId, text: 'Agent', loadState: 'load' })
    const ref = /button "Agent" \[ref=(\w+)\]/.exec(await call('snapshot', { tabId }))![1]
    const tab = tabs.resolve(tabId, (profile) => browser.state(profile)?.generation ?? null)
    const mine = (input === 'f' ? tab.page.mainFrame() : tab.page.frames()[1]).getByText('Mine')
    for (const press of [() => mine.click(), () => mine.press('Enter')]) {
      await tab.page.evaluate(() => (document.title = 'Frames'))
      await call('click', { tabId, ref })
      await press()
      await expect.poll(() => tab.page.title()).toBe('dialog')
    }
    expect(tab.notes).toEqual([])
  },
  30_000,
)

it('gives a person their dialog on a page that opens after the agent has clicked', async () => {
  const pick = 'showOpenFilePicker().catch((error) => (document.title = error.message))'
  fixture(
    'next.html',
    `<!doctype html><title>Next</title><button onclick="f.click()">Mine</button>
    <input id="f" type="file" hidden oncancel="document.title = 'dialog'"><button onclick="${pick}">Newer</button>`,
  )
  const page = fixture(
    'first.html',
    `<!doctype html><title>First</title>
    <button onclick="setTimeout(() => (location.href = 'next.html'), 400)">On</button>`,
  )
  const { tabId } = JSON.parse(await call('open_tab', { profile: 'chooser', url: page }))
  await call('wait_for', { tabId, text: 'On' })
  const tab = tabs.resolve(tabId, (profile) => browser.state(profile)?.generation ?? null)
  for (const [mine, title] of [
    ['Mine', /^dialog$/],
    ['Newer', /The user aborted/],
  ] as const) {
    await call('navigate', { tabId, url: page })
    const ref = /button "On" \[ref=(\w+)\]/.exec(await call('snapshot', { tabId }))![1]
    await call('click', { tabId, ref })
    await tab.page.getByText(mine).click({ delay: 80 })
    await expect.poll(() => tab.page.title()).toMatch(title)
  }
  expect(tab.notes).toEqual([])
}, 30_000)

it('opens the newer file picker for a person at their first press, not for the page', async () => {
  // Without a window Chrome refuses both ways; only its reason says whether it was caught.
  const page = fixture(
    'picker.html',
    `<!doctype html><title>Picker</title><script>
      const pick = () => showOpenFilePicker().catch((error) => (document.title = error.message))
    </script><button onclick="${whenTold('pick()')}">Agent</button><button onclick="pick()">Mine</button>`,
  )
  const { tabId } = JSON.parse(await call('open_tab', { profile: 'chooser', url: page }))
  await call('wait_for', { tabId, text: 'Agent' })
  const ref = /button "Agent" \[ref=(\w+)\]/.exec(await call('snapshot', { tabId }))![1]
  const tab = tabs.resolve(tabId, (profile) => browser.state(profile)?.generation ?? null)
  expect(JSON.parse(await call('click', { tabId, ref }))).toEqual({ ok: true })
  await tab.page.evaluate('window.go = true')
  await expect.poll(() => tab.page.title()).toMatch(/Intercepted/)
  expect(tab.notes.splice(0)).toEqual([expect.stringMatching(/upload_file/)])
  await tab.page.evaluate(() => (document.title = 'Intercepted, so far'))
  // A finger holds the button down for about a tenth of a second.
  await tab.page.getByText('Mine').click({ delay: 80 })
  await expect.poll(() => tab.page.title()).not.toMatch(/Intercepted/)
  // Enter leaves no time to let go: the picker stays shut, but it was the person's press.
  await call('hover', { tabId, ref })
  await tab.page.getByText('Mine').press('Enter')
  await expect.poll(() => tab.page.title()).toMatch(/Intercepted/)
  expect(tab.notes).toEqual([])
}, 30_000)

it('tells the agent when the page asks for a file only after the click', async () => {
  const slow = fixture(
    'slow.html',
    `<!doctype html><button onclick="${whenTold('f.click()')}">Add later</button>
    <input id="f" type="file" hidden oncancel="document.title = 'a dialog opened'"
      onchange="document.title = this.files[0].name">`,
  )
  const { tabId } = JSON.parse(await call('open_tab', { profile: 'chooser', url: slow }))
  await call('wait_for', { tabId, text: 'Add later' })
  const ref = /button "Add later" \[ref=(\w+)\]/.exec(await call('snapshot', { tabId }))![1]
  expect(JSON.parse(await call('click', { tabId, ref }))).toEqual({ ok: true })
  const tab = tabs.resolve(tabId, (profile) => browser.state(profile)?.generation ?? null)
  await tab.page.evaluate('window.go = true')
  await expect
    .poll(() => call('snapshot', { tabId }), { timeout: 10_000 })
    .toMatch(/Nothing was chosen.*upload_file/)
  expect(await call('evaluate', { tabId, expression: 'document.title' })).toBe('""')
  await call('upload_file', { tabId, ref, paths: [fixture('late.txt', 'late')] })
  expect(await call('evaluate', { tabId, expression: 'document.title' })).toBe('"late.txt"')
}, 30_000)

it('catches for an action that begins while the catching of the one before it runs out', async () => {
  const tabId = await openFixture()
  const tab = tabs.resolve(tabId, (profile) => browser.state(profile)?.generation ?? null)
  const ref = await uploadControl(tabId)
  await call('hover', { tabId, ref })
  // Chrome confirms the second action's catching only after the first one's time is over.
  type Channel = { updateSubscription(params: { enabled: boolean }): Promise<void> }
  const page = tab.page as unknown as { _channel: Channel }
  const channel = page._channel
  const slowly = async (params: { enabled: boolean }) => {
    await channel.updateSubscription(params)
    if (params.enabled) await new Promise((resolve) => setTimeout(resolve, 6500))
  }
  page._channel = new Proxy(channel, {
    get: (real, name) => (name === 'updateSubscription' ? slowly : Reflect.get(real, name)),
  })
  const result = JSON.parse(await call('click', { tabId, ref }))
  page._channel = channel
  expect(result.notes).toEqual([expect.stringMatching(/No system dialog was shown/)])
  const canceled = await call('evaluate', {
    tabId,
    expression: 'document.body.dataset.chooserCanceled ?? "no dialog"',
  })
  expect(canceled).toBe('"no dialog"')
}, 30_000)

it('reports the chooser on a failed action without repeating the note on the next call', async () => {
  const tabId = await openFixture()
  const ref = await uploadControl(tabId)
  await expect(call('download', { tabId, ref, timeoutMs: 5000 })).rejects.toThrow(
    /nothing was chosen.*timeout/i,
  )
  expect(await call('snapshot', { tabId })).not.toContain('Nothing was chosen')
}, 30_000)
