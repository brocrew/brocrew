import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, open, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright'

const [desktop, scratch, evidence] = process.argv.slice(2)
const { clock } = JSON.parse(await readFile(join(evidence, 'clock.json'), 'utf8'))
const home = join(scratch, 'home')
const data = join(scratch, 'data')
await Promise.all(
  ['', 'config', 'cache', 'tmp'].map((path) => mkdir(join(home, path), { recursive: true })),
)
const port = 9451
const env = {
  HOME: home,
  PATH: '/usr/local/bin:/usr/bin:/bin',
  DISPLAY: process.env.DISPLAY,
  XAUTHORITY: process.env.XAUTHORITY,
  XDG_CONFIG_HOME: join(home, 'config'),
  XDG_CACHE_HOME: join(home, 'cache'),
  TMPDIR: join(home, 'tmp'),
  LANG: 'en_US.UTF-8',
  TZ: 'UTC',
  BROCREW_QA: '1',
  BROCREW_SKIP_UPDATE_CHECK: '1',
  DISABLE_AUTOUPDATER: '1',
}
let app
let browser
let page
async function start(at) {
  const log = await open(join(evidence, 'app.log'), 'a')
  app = spawn(
    join(desktop, 'node_modules/electron/dist/electron'),
    [
      desktop,
      '--no-sandbox',
      '--password-store=basic',
      `--user-data-dir=${data}`,
      `--remote-debugging-port=${port}`,
    ],
    { env, stdio: ['ignore', log.fd, log.fd] },
  )
  await log.close()
  const until = Date.now() + 90_000
  while (!page && Date.now() < until && app.exitCode === null) {
    browser ??= await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => undefined)
    page = browser
      ?.contexts()[0]
      ?.pages()
      .find((one) => /\/index\.html/.test(one.url()))
    if (!page) await wait(300)
  }
  assert(page, 'The built app did not open its renderer')
  await page.setViewportSize({ width: 1370, height: 900 })
  await page.clock.setFixedTime(new Date(at))
}
async function stop() {
  if (app && app.exitCode === null && app.signalCode === null) {
    const exited = once(app, 'exit')
    const session = await browser?.newBrowserCDPSession().catch(() => null)
    if (session) await Promise.race([session.send('Browser.close').catch(() => null), wait(1_000)])
    if (!(await Promise.race([exited.then(() => true), wait(4_000, false)]))) {
      app.kill()
      await Promise.race([exited, wait(3_000)])
    }
  }
  await browser?.close().catch(() => undefined)
  browser = undefined
  page = undefined
}
try {
  await start(clock)
  const test = (name) => page.locator(`[data-cy="${name}"]:visible`).first()
  let files = test('files-page')
  const marks = () => files.locator('[data-cy="document-mark"]').allTextContents()
  const rows = () => files.locator('[data-cy="document-row"]').all()
  async function settles(check, label) {
    const limit = Date.now() + 25_000
    while (!(await check())) {
      if (Date.now() > limit) throw new Error(label)
      await wait(100)
    }
  }
  async function theme(id) {
    const answer = await page.evaluate((needed) => window.api.themes.set(needed), id)
    assert.equal(answer.active, id)
    await page.waitForFunction((needed) => document.documentElement.dataset.theme === needed, id)
  }
  await test('rail-files').waitFor({ timeout: 60_000 })
  await page.clock.setFixedTime(new Date(clock))
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('brocrew:files-attention:')) localStorage.removeItem(key)
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.clock.setFixedTime(new Date(clock))
  await test('rail-files').click()
  await settles(async () => (await rows()).length === 7, 'Seven shown rows did not load')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  assert.deepEqual(await marks(), [])
  console.log('First local day: seven rows and no marks')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.clock.setFixedTime(new Date(clock + 86_400_000))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await settles(
    async () => (await marks()).length === 3,
    'Expected three marks across the day change',
  )
  assert.deepEqual(
    (await marks()).map((word) => word.trim()),
    ['Updated', 'New', 'New'],
  )
  const order = async () =>
    files
      .locator('[data-cy="document-row"]')
      .evaluateAll((items) => items.map((row) => row.dataset.document))
  assert.deepEqual((await order()).slice(0, 3), ['doc_menu', 'doc_form', 'doc_month'])
  for (const [mode, id] of [
    ['dark', 'crew-night'],
    ['light', 'defined'],
  ]) {
    await theme(id)
    await files.screenshot({ path: join(evidence, `files-${mode}.png`), animations: 'disabled' })
  }
  const menu = files.locator('[data-document="doc_menu"]')
  await menu.click()
  await test('canonical-document-viewer').waitFor()
  await settles(
    async () => (await marks()).length === 2,
    'Opening the marked row did not clear its mark',
  )
  await page.keyboard.press('Escape')
  await test('canonical-document-viewer').waitFor({ state: 'hidden' })
  await test('documents-heading').click()
  const choices = page.locator('[data-cy="documents-from-one"]:visible')
  const choicesText = await choices.allTextContents()
  console.log('Conversation filter choices:', choicesText.map((word) => word.trim()).join(' | '))
  const bakery = page.locator('[data-cy="documents-from-one"][data-conversation="bakery"]:visible')
  await bakery.click({ timeout: 10_000 })
  await settles(
    async () => (await marks()).length === 1,
    'The picked conversation did not retain its own mark',
  )
  assert.deepEqual((await order()).slice(0, 1), ['doc_month'])
  await files.screenshot({ path: join(evidence, 'files-picked.png'), animations: 'disabled' })
  console.log('After day change: the order, preview clearing and conversation filter passed')
  await stop()
  await start(clock + 86_400_000)
  files = test('files-page')
  await test('rail-files').click()
  await settles(
    async () => (await marks()).length === 2,
    'Opening the file was not remembered across an app restart',
  )
  await page.clock.setFixedTime(new Date(clock + 2 * 86_400_000))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await settles(
    async () => (await marks()).length === 0,
    'Old marks did not clear after the next local day',
  )
  console.log('Restart persisted the open, and a second day change cleared the old marks')
} finally {
  await stop()
}
