// The hosted walk starts one owned copy of the built app and stops that exact child.
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export const OUT = path.resolve('out')
fs.mkdirSync(OUT, { recursive: true })
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
export const step = (s) => fs.appendFileSync(path.join(OUT, 'steps.txt'), s + '\n')
export const note = step
export let browser, page
let child

export async function start() {
  const { RUNNER_ENVIRONMENT, WALK_HOME, WALK_APP } = process.env
  if (RUNNER_ENVIRONMENT !== 'github-hosted' || !WALK_HOME || !WALK_APP) {
    throw new Error('This walk requires a disposable hosted runner and its explicit app and home.')
  }
  fs.mkdirSync(WALK_HOME, { recursive: true, mode: 0o700 })
  const out = fs.openSync(path.join(OUT, 'app.out'), 'a')
  const proxy = 'http://127.0.0.1:8765'
  const ca = path.resolve('certs/ca.pem')
  try {
    child = spawn(WALK_APP, [
      '--use-mock-keychain',
      '--remote-debugging-port=9223',
      '--user-data-dir=' + path.join(WALK_HOME, 'app-data'),
    ], {
      stdio: ['ignore', out, out],
      env: {
        PATH: process.env.PATH,
        TMPDIR: process.env.TMPDIR,
        HOME: WALK_HOME,
        CFFIXED_USER_HOME: WALK_HOME,
        BROCREW_SKIP_UPDATE_CHECK: '1',
        HTTPS_PROXY: proxy,
        HTTP_PROXY: proxy,
        NO_PROXY: '127.0.0.1,localhost',
        NODE_USE_ENV_PROXY: '1',
        NODE_EXTRA_CA_CERTS: ca,
        SSL_CERT_FILE: ca,
      },
    })
  } finally {
    fs.closeSync(out)
  }
  let startupError
  child.once('error', (error) => { startupError = error })
  for (let attempt = 0; attempt < 90 && !browser; attempt++) {
    if (startupError) throw startupError
    if (child.exitCode !== null) throw new Error('The built app exited before its window opened.')
    try {
      browser = await chromium.connectOverCDP('http://127.0.0.1:9223', { timeout: 2000 })
    } catch {
      await sleep(2000)
    }
  }
  if (!browser) throw new Error('The app did not answer the walk driver.')
  for (let attempt = 0; attempt < 60 && !page; attempt++) {
    page = browser.contexts()[0]?.pages().find((candidate) => candidate.url().startsWith('file:'))
    if (!page) await sleep(1000)
  }
  if (!page) throw new Error('The built app did not open its main window.')
  page.setDefaultTimeout(15000)
  await sleep(8000)
}

export async function quit() {
  await browser?.close().catch(() => {})
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  if (!child.pid) return
  const exited = new Promise((resolve) => child.once('exit', resolve))
  child.kill('SIGTERM')
  await Promise.race([exited, sleep(5000)])
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  await Promise.race([exited, sleep(2000)])
}

export const cy = (n) => page.locator(`[data-cy="${n}"]`).first()
export const text = async () => (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ')
export const shot = async (name) => { await page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => {}); note(`[${name}] ${(await text().catch(() => '')).slice(0, 700)}`) }
// one check: run it, keep a picture, say pass or fail, and carry on
export const results = []
export async function check(name, fn) {
  step(name)
  try { const detail = await fn(); results.push({ name, ok: true, detail: detail ?? '' }) } catch (e) { results.push({ name, ok: false, detail: e.message.slice(0, 400) }); await shot(`fail-${results.length}`).catch(() => {}); await page?.keyboard.press('Escape').catch(() => {}) }
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1))
}
export const expect = (cond, what) => { if (!cond) throw new Error(what) }
export async function providers() { await cy('rail-settings').click(); await sleep(1200); await page.getByRole('tab', { name: 'Providers', exact: true }).click(); await sleep(1500) }
export async function addKey(key) {
  await providers(); await cy('provider-tile-claude').click(); await sleep(800)
  if (await cy('connection-add').count()) { await cy('connection-add').click(); await sleep(800) }
  await page.locator('[data-cy="connection-add-api-key"]:visible').first().click(); await sleep(1200)
  await page.locator('input[type="password"]:visible').fill(key); await page.keyboard.press('Enter'); await sleep(8000)
}
export async function newConversation(words, mode = 'auto', hold = 0) {
  await cy('new-conversation').click(); await sleep(2000)
  if (!(await cy('model-picker-panel').isVisible().catch(() => false))) await cy('model-picker-face').click(); await sleep(1000)
  await cy('model-picker-choose-claude').click().catch(() => {}); await sleep(600)
  await page.locator('[data-cy="model-picker-row"]').filter({ hasText: /haiku/i }).locator('input').first().click(); await sleep(400); await cy('model-picker-take').click(); await sleep(1200)
  if (await cy(`choose-${mode}`).isVisible().catch(() => false)) await cy(`choose-${mode}`).click()
  await cy('prompt-input').fill(words); await cy('send-prompt').click(); await sleep(hold || 6000)
}
export const openByTitle = async (t) => { await page.locator(`[data-cy^="open-session-"][title*="${t}"]`).first().click(); await sleep(2000) }
export const transcript = async () => (await cy('transcript').innerText()).replace(/\s+/g, ' ')
