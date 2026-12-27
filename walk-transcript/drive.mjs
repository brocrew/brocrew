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
  for (const size of [1000, 2000, 5000]) {
    for (const kind of ['append', 'delta', 'tool']) {
      const initial = size - 24
      const expected = initial + (kind === 'append' ? 0 : 1)
      await page.evaluate(input => window.seedTranscript(input), { size: initial, kind })
      await rows.first().waitFor()
      if (await rows.count() !== expected) throw new Error('Expected ' + expected + ' initial rows, got ' + await rows.count())
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(300)
      const samples = []
      for (let index = 0; index < 20; index++) {
        const idleStart = await metrics()
        await frames()
        const before = await metrics()
        await page.evaluate(input => window.changeTranscript(input), { kind, index })
        await frames()
        const after = await metrics()
        samples.push({
          beforeRows: expected + (kind === 'append' ? index : 0),
          taskMs: (after.TaskDuration - before.TaskDuration) * 1000,
          idleTaskMs: (before.TaskDuration - idleStart.TaskDuration) * 1000,
          layoutMs: (after.LayoutDuration - before.LayoutDuration) * 1000,
        })
      }
      const finalCount = expected + (kind === 'append' ? 20 : 0)
      if (await rows.count() !== finalCount) throw new Error('Expected ' + finalCount + ' final rows, got ' + await rows.count())
      if (kind === 'delta' && !(await rows.last().innerText()).includes('Report fragment 19.')) throw new Error('The last delta never rendered')
      if (kind === 'tool' && !(await rows.last().innerText()).includes('Review the map')) throw new Error('The tool row never rendered')
      const result = { size, kind, samples }
      console.log(JSON.stringify(result))
      results.push(result)
    }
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
