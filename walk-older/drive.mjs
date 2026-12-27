import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { openSync, closeSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const [root, out, home, ledger] = process.argv.slice(2)
await mkdir(out, { recursive: true })
for (const dir of [home, `${home}/config`, `${home}/data`, `${home}/cache`]) await mkdir(dir, { recursive: true })
const log = openSync(`${out}/electron.log`, 'a')
const desktop = `${root}/apps/desktop`
const app = spawn(`${desktop}/node_modules/electron/dist/electron`, [
  desktop, `--user-data-dir=${ledger}`, '--no-sandbox', '--password-store=basic', '--remote-debugging-port=9318',
], {
  env: { ...process.env, HOME: home, XDG_CONFIG_HOME: `${home}/config`, XDG_DATA_HOME: `${home}/data`, XDG_CACHE_HOME: `${home}/cache` },
  stdio: ['ignore', log, log],
})
closeSync(log)
let browser
try {
  for (let i = 0; i < 60; i++) {
    try { browser = await chromium.connectOverCDP('http://127.0.0.1:9318'); break } catch { await new Promise(r => setTimeout(r, 1000)) }
  }
  if (!browser) throw new Error('Built app never opened')
  const context = browser.contexts()[0]
  let page
  const deadline = Date.now() + 240_000
  while (Date.now() < deadline && app.exitCode === null) {
    page = context.pages().find(p => p.url().includes('/index.html'))
    if (page) break
    await new Promise(r => setTimeout(r, 1000))
  }
  if (!page) throw new Error('Built renderer never opened: ' + context.pages().map(p => p.url()).join(', '))
  await page.setViewportSize({ width: 1420, height: 900 })
  await page.waitForFunction(() => typeof window.api?.runtime?.earlierHistory === 'function')
  const sessionId = 'fictional-scale-0'
  const reads = await page.evaluate(async (sessionId) => {
    const api = window.api.runtime
    const latest = await api.latestHistory({ sessionId })
    if (!latest.hasOlder) throw new Error('Fixture has no previous page')
    const samples = []
    for (let round = 0; round < 3; round++) {
      let before = latest.from
      for (let page = 0; page < 4; page++) {
        const start = performance.now()
        const read = await api.earlierHistory({ sessionId, before })
        samples.push({ round, page, before, from: read.from, events: read.entries.length, ms: performance.now() - start })
        if (read.from >= before || !read.entries.length) throw new Error('The earlier page did not move')
        before = read.from
      }
    }
    return samples
  }, sessionId)
  console.log('IPC history reads', JSON.stringify(reads))
  await writeFile(`${out}/reads.json`, JSON.stringify(reads, null, 2))

  const target = page.locator(`[data-cy="open-session-${sessionId}"]`).first()
  await target.click({ timeout: 30000 })
  const rows = page.locator('[data-cy=transcript] .entry')
  await rows.first().waitFor()
  const ui = []
  for (let index = 0; index < 3; index++) {
    const count = await rows.count()
    const start = performance.now()
    await page.locator('[data-cy=load-older]').click()
    await page.waitForFunction(count => document.querySelectorAll('[data-cy=transcript] .entry').length > count, count)
    ui.push({ index, rowsBefore: count, rowsAfter: await rows.count(), ms: performance.now() - start })
  }
  console.log('Load earlier messages', JSON.stringify(ui))
  await writeFile(`${out}/ui.json`, JSON.stringify(ui, null, 2))
} finally {
  await browser?.close().catch(() => {})
  if (app.exitCode === null && app.signalCode === null) {
    const ended = once(app, 'exit')
    app.kill('SIGTERM')
    await ended
  }
}
