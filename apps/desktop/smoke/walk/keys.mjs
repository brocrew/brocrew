// A saved web page in its preview: the built app, a made-up key and model.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { heard, home, open, picture, say, startStandin, until, wait } from './app.mjs'
const provider = process.argv[2], standin = startStandin(); await wait(1000)
let now, failed = 0
const cy = (n) => now.page.locator(`[data-cy="${n}"]`), tidy = (t) => t.replace(/\s+/g, ' ').trim()
const idle = () => until('the turn to end', 120_000, async () => (await cy('session-status').first().getAttribute('data-status').catch(() => null)) === 'idle')
async function start(text) {
  await cy('new-conversation').first().click()
  const surface = cy('new-conversation-surface'); await surface.waitFor({ state: 'visible' }); await surface.locator('[data-cy="model-picker-face"]').click()
  const panel = cy('model-picker-panel'); await panel.waitFor({ state: 'visible' })
  const choice = panel.locator(`[data-cy="model-picker-choose-${provider}"]`); if (await choice.count()) await choice.check()
  await panel.locator('[data-cy="model-picker-connection"]', { hasText: 'Walk key' }).locator('input').check()
  const list = panel.locator('[data-cy="model-picker-row"]'); await list.first().waitFor({ state: 'visible', timeout: 120_000 })
  await list.first().locator('input').check(); await panel.locator('[data-cy="model-picker-take"]').click()
  await surface.locator('[data-cy="choose-ask"]').click(); await surface.locator('[data-cy="prompt-input"]').fill(text); await surface.locator('[data-cy="send-prompt"]').click()
  await until(`an answer to ${text}`, 150_000, () => heard().find((h) => h.kind === provider && h.words.at(-1) === text)); await idle()
}
async function step(what, fn) { try { say(`OK ${what}`, await fn()) } catch (e) { failed++; say(`FAILED ${what}`, String(e?.stack ?? e).slice(0, 600)); await picture(now, `failed ${what}`).catch(() => {}) } }
const frame = () => now.page.frames().find((f) => f.url().startsWith('brocrew-page:'))
const watch = () => now.app.evaluate(({ shell }) => { globalThis.did = []; shell.openPath = async (p) => { globalThis.did.push(`opened ${p}`); return '' }; shell.openExternal = async (u) => { globalThis.did.push(`outside ${u}`) } })
const did = () => now.app.evaluate(() => globalThis.did.splice(0))
try {
  mkdirSync(join(home, 'my bakery', 'look'), { recursive: true }); const shop = realpathSync(join(home, 'my bakery')), put = (n, b) => { writeFileSync(join(shop, n), b); return join(shop, n) }
  put('look/style.css', 'body{font:18px Georgia;margin:32px;background:#fdf6ec;color:#3b2a1a}h1{color:#a4501f}img{width:160px;image-rendering:pixelated}td{border:1px solid #c9a27e;padding:6px 14px}#s{font-weight:bold}')
  put('shop.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGOQm3SKJMQwqmFUw/DVAABI7noQMgZNsAAAAABJRU5ErkJggg==', 'base64')); put('more.html', '<title>More</title><h1>More bread</h1>')
  const page = put('home.html', '<!doctype html><html><head><title>Home page draft</title><link rel="stylesheet" href="look/style.css"></head><body><h1>The bakery’s home page</h1><p>Open every day from 8.</p><img src="shop.png" alt="Shop window"><table><tr><td>Rye</td><td>3.20</td></tr><tr><td>Spelt</td><td>3.60</td></tr></table><p id="s">The script has not run.</p><p><a href="https://bakery.example/menu">A link to the web</a> · <a href="https://bakery.example/new" target="_blank">in a new window</a> · <a href="more.html">another page</a></p><script>document.getElementById("s").textContent="The script ran."; try { window.parent.api.runtime; document.title="REACHED" } catch { document.title="kept apart" }</script></body></html>')
  const shopPng = readFileSync(join(shop, 'shop.png')); writeFileSync(join(home, 'secret.png'), shopPng); symlinkSync(join(home, 'secret.png'), join(shop, 'link.png'))
  const nosy = put('nosy.html', `<!doctype html><title>Nosy page</title><h1>Nosy page</h1><img id="own" src="shop.png"><img id="above" src="../secret.png"><img id="whole" src="brocrew-page://doc_x${encodeURI(realpathSync(join(home, 'secret.png')))}"><img id="link" src="link.png"><img id="file" src="file://${encodeURI(realpathSync(join(home, 'secret.png')))}"><img id="web" src="https://bakery.example/x.png"><img src="none.png" onerror="document.title='RAN'"><iframe id="inner" src="more.html" width="200" height="60"></iframe><form action="https://bakery.example/send" target="_blank"><button>Send it</button></form><p><a href="https://bakery.example/top" target="_top">Take the window</a></p>`)
  const report = put('report.html', readFileSync(fileURLToPath(new URL('report.html', import.meta.url))))
  now = await open()
  say('connection', await now.page.evaluate((p) => window.api.runtime.addProviderConnection({ provider: p, kindId: `${p}-api-key`, name: 'Walk key', fields: { key: p === 'claude' ? 'sk-ant-fictional-walk-not-a-real-key' : 'sk-fictional-walk-not-a-real-key' } }).then(() => 'added', (e) => `refused ${e}`), provider)); await now.page.reload(); await wait(3000); await watch()
  const problems = []; now.page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(m.text().slice(0, 220)) })
  await start('hello')
  await step('the page is shown', async () => { await cy('prompt-input').first().fill(`CALLS ${JSON.stringify([['show_to_person', { target: page, about: 'For your eyes first' }]])} SAY The home page is ready.`); await cy('send-prompt').first().click(); await until('the row', 120_000, async () => { const card = cy('permission-allow'); if (await card.count()) await card.last().click().catch(() => {}); return (await cy('shown-file').count()) && tidy(await now.page.locator('.msg.assistant').last().innerText()).includes('The home page is ready.') }); await idle(); return tidy(await cy('shown-file').last().innerText()) })
  // A real key press of the system: 53 is Escape, 49 the space bar.
  const real = (code) => execFileSync('osascript', ['-e', `tell application "System Events" to key code ${code}`], { timeout: 15_000 })
  const pdfOf = (words) => { const parts = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 300] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${words.length + 33} >>\nstream\nBT /F1 24 Tf 40 200 Td (${words}) Tj ET\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']; let out = '%PDF-1.4\n'; const at = []; parts.forEach((p, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${p}\nendobj\n` }); const x = out.length; return `${out}xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF` }
  const pdf = put('menu.pdf', pdfOf('The weekend menu'))
  await now.app.evaluate(({ app, webContents }) => { globalThis.keys = []; const hear = (c) => c.on('before-input-event', (_, i) => { if (i.type === 'keyDown') globalThis.keys.push(`${c.getType()} ${i.key} in ${(c.focusedFrame?.url ?? '?').slice(0, 18)}`) }); webContents.getAllWebContents().forEach(hear); app.on('web-contents-created', (_, c) => hear(c)) })
  const keys = () => now.app.evaluate(() => globalThis.keys.splice(0)), where = () => now.page.evaluate(() => { const a = document.activeElement; return `${a?.tagName} ${a?.getAttribute('data-cy') ?? a?.className ?? ''} ${(a?.getAttribute('aria-label') ?? a?.textContent ?? '').trim().slice(0, 24)} in viewer: ${!!a?.closest('[data-cy="overlay-host"]')}` }), up = () => cy('canonical-document-viewer').count(), shut = async () => { if (await up()) { await cy('close-overlay').first().click(); await wait(400) } }
  for (const [what, path, box] of [['page', page, 'saved-page'], ['PDF', pdf, 'kept-file-pdf']]) {
    await step(`${what}: opened`, async () => { await cy('prompt-input').first().fill(`CALLS ${JSON.stringify([['show_to_person', { target: path }]])} SAY Here is the ${what}.`); await cy('send-prompt').first().click(); await until(what, 120_000, async () => { const card = cy('permission-allow'); if (await card.count()) await card.last().click().catch(() => {}); return tidy(await now.page.locator('.msg.assistant').last().innerText()).includes(`Here is the ${what}.`) }); await idle(); await cy('shown-file-open').last().click(); await cy(box).waitFor({ state: 'visible' }); await wait(2500); await picture(now, `${what} opened`); return { at: await where() } })
    await step(`${what}: Escape without a click in it`, async () => { await now.page.keyboard.press('Escape'); await wait(600); const left = await up(); return { left, heard: await keys() } })
    await step(`${what}: Escape after a click in it`, async () => { await cy('shown-file-open').last().click(); await cy(box).waitFor({ state: 'visible' }); await wait(2500); const b = await cy(box).boundingBox(); await now.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await wait(400); const at = await where(); await now.app.evaluate(({ app, BrowserWindow }) => { app.focus({ steal: true }); BrowserWindow.getAllWindows()[0].focus() }); await wait(500); const front = await now.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFocused()); real(49); await wait(500); const space = await keys(); await picture(now, `${what} clicked`); real(53); await wait(900); const left = await up(); const heard = await keys(); const back = await where(); await shut(); if (left) throw new Error(JSON.stringify({ at, front, space, heard })); return { at, front, space, heard, left, back } })
    await step(`${what}: Tab through it`, async () => { await cy('shown-file-open').last().click(); await cy(box).waitFor({ state: 'visible' }); await wait(2500); const path = []; for (let i = 0; i < 18; i++) { await now.page.keyboard.press('Tab'); await wait(120); path.push(await where()) } const heard = (await keys()).length; await shut(); return { path, heard } })
  }
} catch (error) { failed++; say('FAILED', String(error?.stack ?? error).slice(0, 900)); if (now) await picture(now, 'failed').catch(() => {}) }
await now?.app.close().catch(() => {}); standin.kill(); say('END', { failed }); process.exit(failed ? 1 : 0)
