import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

const [app, root, out, tools] = process.argv.slice(2)
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
assert.equal(process.platform, 'darwin')
const { chromium } = createRequire(join(tools, 'package.json'))('playwright-core')
const home = join(root, 'home')
const data = join(home, 'Library/Application Support/@brobot2/desktop')
for (const dir of [home, data, out, join(home, 'tmp')]) mkdirSync(dir, { recursive: true })
const proxy = 'http://127.0.0.1:19691'
const ca = join(root, 'tls/ca.pem')
const env = {
  HOME: home, CFFIXED_USER_HOME: home, USER: process.env.USER,
  PATH: join(tools, 'node_modules/.bin') + ':/usr/bin:/bin:/usr/sbin:/sbin',
  TMPDIR: join(home, 'tmp'), LANG: 'en_US.UTF-8',
  HTTPS_PROXY: proxy, https_proxy: proxy, HTTP_PROXY: proxy, http_proxy: proxy,
  ALL_PROXY: proxy, NO_PROXY: 'localhost,127.0.0.1',
  NODE_EXTRA_CA_CERTS: ca, SSL_CERT_FILE: ca, CODEX_CA_CERTIFICATE: ca,
  ANTHROPIC_BASE_URL: 'https://api.anthropic.com',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  BROCREW_QA: '1', BROCREW_SKIP_UPDATE_CHECK: '1', DISABLE_AUTOUPDATER: '1',
}
const log = (line) => appendFileSync(join(out, 'steps.txt'), line + '\n')
const fd = openSync(join(out, 'app.log'), 'a')
const child = spawn(join(app, 'Contents/MacOS/BroCrew'), [
  '--brobot-hidden', '--use-mock-keychain', '--user-data-dir=' + data,
  '--remote-debugging-port=9446',
], { env, stdio: ['ignore', fd, fd] })
closeSync(fd)
child.on('error', (error) => log(String(error)))
const results = {}
let browser, page
const markerLog = join(out, 'model.log')
const receipts = (mark) => existsSync(markerLog) ? readFileSync(markerLog, 'utf8')
  .split('\n').filter((line) => line.includes(' WALK_RECEIPT '))
  .map((line) => JSON.parse(line.split(' WALK_RECEIPT ')[1]))
  .filter((line) => line.marker === mark) : []
async function until(label, read, seconds = 45) {
  const end = Date.now() + seconds * 1000
  while (Date.now() < end) {
    const value = await read()
    if (value) return value
    await pause(250)
  }
  throw new Error(label + ' was not seen in ' + seconds + ' seconds')
}
const byId = (name) => page.locator('[data-cy="' + name + '"]:visible').first()
const shot = (name) => page.screenshot({ path: join(out, name + '.png'), timeout: 5000 }).catch((error) => log(String(error)))
async function make(provider, approvalMode, cwd) {
  mkdirSync(cwd, { recursive: true })
  const connectionId = provider + ':api-key'
  return page.evaluate(async ({ provider, approvalMode, cwd, connectionId }) => (
    await window.api.runtime.createSession({
      provider, approvalMode, cwd, connectionId,
      model: provider === 'codex' ? 'gpt-6.3-astra' : 'haiku',
      ...(provider === 'codex' ? { reasoningEffort: 'low' } : {}),
    })
  ).sessionId, { provider, approvalMode, cwd, connectionId })
}
async function send(sessionId, mark, command) {
  const text = 'Walk ' + mark + ' DO64(' + Buffer.from(command).toString('base64') + ')'
  await page.evaluate(({ text, sessionId }) => window.api.runtime.send({ text, sessionId }), { text, sessionId })
}
async function show(id) {
  await byId('open-session-' + id).click({ timeout: 15000 })
  await byId('transcript').waitFor({ timeout: 20000 })
}
async function check(mark, run) {
  try { results[mark] = await run() }
  catch (error) { results[mark] = { error: String(error) }; await shot(mark + '-failed'); process.exitCode = 1 }
  finally { writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2) + '\n') }
}
try {
  browser = await until('App debugging endpoint', () => chromium.connectOverCDP('http://127.0.0.1:9446', { timeout: 1800 }).catch(() => null))
  page = await until('App window', () => browser.contexts()[0]?.pages().find((candidate) => /^(file|app):/.test(candidate.url())))
  await page.waitForFunction(() => window.api?.runtime !== undefined, null, { timeout: 60000 })
  await byId('rail-settings').waitFor({ timeout: 60000 })
  await check('6-claude-sign-in-help', async () => {
    await byId('rail-settings').click()
    await page.getByRole('tab', { name: 'Providers', exact: true }).click()
    await byId('provider-tile-claude').click()
    await shot('6-claude-provider')
    const add = byId('connection-add')
    if (await add.isVisible()) await add.click()
    await byId('connection-add-sign-in').click({ timeout: 15000 })
    await shot('6-claude-sign-in-option')
    const details = (await page.locator('body').innerText()).slice(0, 3500)
    await page.keyboard.press('Escape')
    return { details }
  })
  for (const provider of ['codex', 'claude']) {
    await check('key-' + provider, async () => {
      const saved = await page.evaluate((provider) => window.api.runtime.setApiKey({
        provider, connectionId: provider + ':api-key',
        key: (provider === 'claude' ? 'sk-ant-' : 'sk-') + 'made-up-hosted-walk-not-real',
      }), provider)
      assert.equal(saved.refused, undefined, saved.refused)
      return { configured: true }
    })
  }
  await check('2-codex-ask', async () => {
    const cwd = join(home, 'case-2'), file = join(cwd, 'fixture.txt'), mark = 'codex-asks-file'
    const id = await make('codex', 'ask', cwd)
    await show(id)
    await send(id, mark, 'run printf changed > fixture.txt ;; say done-case-two')
    await until('Model issued file command', () => receipts(mark).some(({ stage }) => stage === 'tool'))
    await until('Permission card, file write or final', async () =>
      existsSync(file) || await byId('permission-card').count() || receipts(mark).some(({ stage }) => stage === 'answer'))
    const cards = await byId('permission-card').count()
    await shot('2-ask')
    return { cards, file: existsSync(file) ? readFileSync(file, 'utf8') : null, receipts: receipts(mark) }
  })
  for (const provider of ['codex', 'claude']) {
    const mark = provider + '-left'
    await check('3-' + provider + '-stop', async () => {
      const cwd = join(home, 'case-3-' + provider)
      const started = join(cwd, 'started'), late = join(cwd, 'late')
      const id = await make(provider, 'auto', cwd)
      await show(id)
      await send(id, mark, 'back printf started > started; sleep 47; printf late > late ;; wait 120 ;; say done-case-three')
      await until('Command started', () => existsSync(started))
      assert.equal(existsSync(late), false, 'Command finished before Stop')
      await byId('interrupt-session').click({ timeout: 10000 })
      const stoppedAt = Date.now()
      assert.equal(existsSync(late), false, 'Command finished as Stop was pressed')
      await pause(6000)
      await shot('3-' + provider + '-stopped')
      await pause(75000)
      const after = receipts(mark).filter(({ at }) => at >= stoppedAt)
      const transcript = await byId('transcript').textContent()
      await shot('3-' + provider + '-later')
      return { stoppedAt, lateFile: existsSync(late), answeredAfterStop: transcript.includes('done-case-three'), receiptsAfterStop: after }
    })
  }
} finally {
  if (browser) {
    const session = await browser.newBrowserCDPSession().catch(() => null)
    if (session) await Promise.race([session.send('Browser.close').catch(() => {}), pause(4000)])
  }
  for (let i = 0; i < 30 && child.exitCode === null && child.signalCode === null; i++) await pause(250)
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
}
