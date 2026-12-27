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
  const cap = Number(process.argv[5])
  const read = async () => page.evaluate(() => {
    const stream = document.querySelector('[data-cy=transcript]')
    const rows = [...stream.querySelectorAll('.entry')]
    const anchor = stream.querySelector('[data-ordinal="100"]')
    const selection = window.getSelection()
    return {
      rows: rows.length,
      first: rows[0]?.dataset.ordinal,
      last: rows.at(-1)?.dataset.ordinal,
      anchorPresent: anchor !== null,
      anchorSelected: anchor !== null && selection.containsNode(anchor, true),
      selectedChars: selection.toString().length,
      scrollTop: stream.scrollTop,
      distanceFromBottom: stream.scrollHeight - stream.scrollTop - stream.clientHeight,
    }
  })
  await page.evaluate(() => window.seedTranscript({ size: 2000, kind: 'append' }))
  await page.locator('[data-cy=transcript] [data-ordinal="100"]').waitFor()
  await page.evaluate(() => {
    const stream = document.querySelector('[data-cy=transcript]')
    const anchor = stream.querySelector('[data-ordinal="100"]')
    const last = stream.querySelector('[data-ordinal="1999"]')
    stream.scrollTop += anchor.getBoundingClientRect().top - stream.getBoundingClientRect().top
    const range = document.createRange()
    range.setStartBefore(anchor)
    range.setEndAfter(last)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
  })
  await page.waitForTimeout(250)
  const before = await read()
  if (before.rows !== 2000 || !before.anchorSelected || before.distanceFromBottom < 400) throw new Error('The reader was not selecting earlier lines')
  await page.evaluate(() => window.changeTranscript({ kind: 'append', index: 0 }))
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const after = await read()
  if (cap === 5000 && (after.rows !== 2001 || !after.anchorSelected)) throw new Error('Baseline lost the selected page')
  if (cap === 2000 && (after.rows !== 1500 || after.anchorPresent || after.anchorSelected)) throw new Error('Lower cap did not exercise the released page')
  const result = { cap, before, after }
  console.log(JSON.stringify(result))
  await writeFile(`${out}/cap.json`, JSON.stringify(result, null, 2))
} finally {
  await browser?.close().catch(() => {})
  if (app.exitCode === null && app.signalCode === null) {
    const ended = once(app, 'exit')
    app.kill('SIGTERM')
    await ended
  }
}
