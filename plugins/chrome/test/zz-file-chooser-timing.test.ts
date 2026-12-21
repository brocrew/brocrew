import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ChromeBrowser } from '../src/browser/chromeBrowser.js'
import { createProfileStore } from '../src/profiles/store.js'
import { browserEnvironment } from '../src/shared/browser/browser-environment.js'
import { createKeyedSerializer } from '../src/shared/browser/browser-lease.js'
import { TabRegistry } from '../src/tabs.js'
import { createAgentChromeTools } from '../src/tools/index.js'
import { createWindowTasks } from '../src/windows.js'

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

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'brocrew-file-chooser-'))
  const store = createProfileStore({ home })
  store.create('chooser', 'panel')
  store.setFlags('chooser', { enabled: true })
  browser = new ChromeBrowser({
    dirOf: store.dirOf,
    launchContext: ({ profileDir }) =>
      chromium.launchPersistentContext(profileDir, {
        channel: 'chrome',
        headless: true,
        // Let Chrome resolve the Windows account paths when checking the disposable profile.
        ...(process.platform === 'win32' ? { env: browserEnvironment() } : {}),
      }),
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
  const closing = performance.now()
  await browser.closeAll()
  const closedMs = Math.round(performance.now() - closing)
  const codes: string[] = []
  const removing = performance.now()
  let tries = 0
  for (;;) {
    tries++
    try {
      fs.rmSync(home, { recursive: true, force: true })
      break
    } catch (error) {
      codes.push(String((error as NodeJS.ErrnoException).code))
      if (performance.now() - removing > 30_000) {
        console.log('ZZCHOOSER gave up after 30 s')
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }
  console.log(
    `ZZCHOOSER closeAllMs=${closedMs} removedAfterMs=${Math.round(performance.now() - removing)} tries=${tries} codes=${[...new Set(codes)].join(',')}`,
  )
}, 60_000)

describe.each(Array.from({ length: 20 }, (_, round) => round))('round %i', () => {
  it('leaves the native chooser available to a person between agent actions', async () => {
    const tabId = await openFixture()
    const tab = tabs.resolve(tabId, (profile) => browser.state(profile)?.generation ?? null)
    expect(tab.page.listenerCount('filechooser')).toBe(0)

    const ref = await uploadControl(tabId)
    expect(JSON.parse(await call('click', { tabId, ref })).notes).toHaveLength(1)
    expect(tab.page.listenerCount('filechooser')).toBe(0)

    await tab.page.getByRole('button', { name: 'Add document' }).click()
    await tab.page.waitForFunction(() => document.body.dataset.chooserCanceled === 'yes')
    expect(tab.notes).toEqual([])
  }, 60_000)
})
