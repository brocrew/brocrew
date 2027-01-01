// ui.mjs <shot> "<js using page, cy, flat>": one step in the running window, then a picture and what is on screen.
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright-core')
const [, , name, code = ''] = process.argv
const browser = await chromium.connectOverCDP('http://127.0.0.1:9457'), page = browser.contexts()[0].pages().find((p) => p.url().startsWith('file:'))
page.setDefaultTimeout(15000)
await page.waitForFunction(() => window.api?.runtime !== undefined, null, { timeout: 240000 })
const cy = (n) => page.locator(`[data-cy="${n}"]:visible`).first(), wait = (s) => new Promise((r) => setTimeout(r, s * 1000))
const flat = async (l) => (await l.innerText({ timeout: 8000 }).catch(() => '?')).replace(/\s+/g, ' ')
try { await new (Object.getPrototypeOf(async () => {}).constructor)('page', 'cy', 'flat', 'wait', code)(page, cy, flat, wait) } catch (e) { console.log('STEP FAILED', String(e).split('\n').slice(0, 4).join(' | ')) }
await wait(2); await page.screenshot({ path: `${process.env.OUT}/${name}.png` }).catch(() => {})
console.log('screen:', (await flat(page.locator('body'))).slice(0, 900))
console.log('controls:', (await page.locator('[data-cy]:visible').evaluateAll((l) => [...new Set(l.map((e) => e.dataset.cy.replace(/-[0-9a-f-]{20,}$/, '')))])).join(' '))
await browser.close()
