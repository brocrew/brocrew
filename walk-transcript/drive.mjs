import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { openSync, closeSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const [root, out, home] = process.argv.slice(2)
await mkdir(out, { recursive: true })
for (const dir of [home, `${home}/config`, `${home}/data`, `${home}/cache`]) await mkdir(dir, { recursive: true })
const log = openSync(`${out}/electron.log`, 'a')
const desktop = `${root}/apps/desktop`
const app = spawn(`${desktop}/node_modules/electron/dist/electron`, [
  desktop, '--no-sandbox', '--password-store=basic', '--remote-debugging-port=9318',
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
  for (let i = 0; i < 60; i++) {
    page = context.pages().find(p => p.url().includes('/index.html'))
    if (page) break
    await new Promise(r => setTimeout(r, 1000))
  }
  if (!page) throw new Error('Built renderer never opened')
  await page.setViewportSize({ width: 1420, height: 900 })
  await page.waitForFunction(() => typeof window.seedTranscript === 'function')
  const cdp = await context.newCDPSession(page)
  await cdp.send('Performance.enable', { timeDomain: 'threadTicks' })
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]))
  const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const rows = page.locator('[data-cy=transcript] .entry')
  const results = []
  for (const size of [500, 2000, 5000]) {
    const start = size - 20
    await page.evaluate(n => window.seedTranscript(n), start)
    await rows.first().waitFor()
    if (await rows.count() !== start) throw new Error('Expected ' + start + ' initial rows, got ' + await rows.count())
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(300)
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 500 })
    await cdp.send('Profiler.start')
    const samples = []
    for (let index = 0; index < 20; index++) {
      const idleStart = await metrics()
      await frames()
      const before = await metrics()
      await page.evaluate(() => window.addTranscriptLine())
      await frames()
      const after = await metrics()
      samples.push({
        beforeRows: start + index,
        taskMs: (after.TaskDuration - before.TaskDuration) * 1000,
        idleTaskMs: (before.TaskDuration - idleStart.TaskDuration) * 1000,
        scriptMs: (after.ScriptDuration - before.ScriptDuration) * 1000,
        layoutMs: (after.LayoutDuration - before.LayoutDuration) * 1000,
      })
    }
    const { profile } = await cdp.send('Profiler.stop')
    await writeFile(`${out}/${size}.cpuprofile`, JSON.stringify(profile))
    if (await rows.count() !== size) throw new Error('Expected ' + size + ' final rows, got ' + await rows.count())
    const result = { size, samples }
    console.log(JSON.stringify(result))
    results.push(result)
  }
  await writeFile(`${out}/measurements.json`, JSON.stringify(results, null, 2))
} finally {
  await browser?.close().catch(() => {})
  if (app.exitCode === null && app.signalCode === null) {
    const ended = once(app, 'exit')
    app.kill('SIGTERM')
    await ended
  }
}
