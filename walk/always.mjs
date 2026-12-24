// What does "Always allow" allow from then on, for a plugin's tool, an edited file and a file outside the folder? Claude or Codex, under Ask.
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { chromium } from 'playwright-core'
import { pluginPage } from '../scripts/gates/plugin-packaged/cdp.mjs'
const win = process.platform === 'win32', out = process.env.OUT, exe = process.env.APP_EXE
mkdirSync(out, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), say = (...a) => console.log('WALK', ...a)
let shot = 0, app, port, browser, page
const name = (n, end) => join(out, `${String(++shot).padStart(2, '0')}-${n}.${end}`)
function screen(n) {
  const f = name(`${n}-screen`, 'png')
  if (win) spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.SystemInformation]::VirtualScreen; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; $g=[Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Left,$b.Top,0,0,$i.Size); $i.Save('${f}')`]); else spawnSync('screencapture', ['-x', f])
}
/** What a person sees: a picture, the words, and what can be pressed. */
async function look(n) {
  const f = name(n, 'png'); await page.screenshot({ path: f }).catch((e) => say('no picture', n, String(e).split('\n')[0]))
  const seen = await page.evaluate(() => {
    const vis = (e) => { const b = e.getBoundingClientRect(), s = getComputedStyle(e); return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' && b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth }
    const label = (e) => (e.getAttribute('aria-label') || e.innerText || e.placeholder || e.title || '').replace(/\s+/g, ' ').trim().slice(0, 90)
    return { text: document.body.innerText.replace(/\n{2,}/g, '\n'), can: [...document.querySelectorAll('button,a[href],input,textarea,select,[role=menuitem],[contenteditable=true]')].filter(vis).map((e) => `${e.tagName.toLowerCase()}${e.disabled ? ' (off)' : ''}: ${label(e)}${e.title && e.title !== label(e) ? ` {${e.title}}` : ''} [${e.dataset.cy ?? ''}]`) }
  }).catch((e) => ({ text: String(e), can: [] }))
  appendFileSync(join(out, 'screens.txt'), `\n\n######## ${f.split(/[\\/]/).pop()} (${new Date().toISOString().slice(11, 19)})\n${seen.text}\n--- can press:\n${seen.can.join('\n')}\n`)
}
async function attach() {
  for (const until = Date.now() + 120_000; ; ) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break } catch (e) { if (Date.now() > until) throw e; await sleep(700) } }
  for (const until = Date.now() + 60_000; ; ) { page = browser.contexts().flatMap((c) => c.pages()).find((p) => !/^(devtools|brocrew-plugin|about:blank)/.test(p.url()) && p.url() !== ''); if (page) break; if (Date.now() > until) throw new Error('no window'); await sleep(400) }
}
async function start(n) {
  port = 9300 + Math.floor(Math.random() * 500); app = spawn(exe, [`--remote-debugging-port=${port}`, ...(process.env.APP_ARGS ? process.env.APP_ARGS.split('|') : []), ...(win ? [] : ['--use-mock-keychain'])], { stdio: 'ignore', env: { ...process.env, ANTHROPIC_BASE_URL: 'http://127.0.0.1:8766', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } }); app.on('exit', (c, s) => say('app ended', c, s))
  await attach(); await page.waitForSelector('[data-cy="new-conversation"]', { timeout: 90_000 }).catch(() => say('no new-conversation button after 90 s')); await sleep(1500); await look(`${n}-at-once`); await sleep(9000); await look(n)
}
/** Presses the first thing that can be pressed and carries these words. */
async function press(words, wait = 1500) {
  const all = page.locator('button,a[href],[role=menuitem],label,summary').filter({ hasText: words })
  for (let i = 0; i < await all.count(); i++) {
    const b = all.nth(i)
    // Only what lies in front, as for a person: a button behind an open window does not count.
    const front = await b.evaluate((e) => { if (e.disabled) return false; const r = e.getBoundingClientRect(); if (!r.width) return false; if (r.bottom > innerHeight || r.top < 0) e.scrollIntoView({ block: 'center' }); const q = e.getBoundingClientRect(), t = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2); return !!t && (e === t || e.contains(t)) }).catch(() => false)
    if (!front) continue
    const t = (await b.innerText()).replace(/\s+/g, ' ').slice(0, 80)
    if (await b.click({ timeout: 4000 }).then(() => true, (e) => (say('could not press', t, String(e).split('\n')[0]), false))) { say('PRESS', JSON.stringify(t)); await sleep(wait); return true }
  }
  say('NOTHING TO PRESS FOR', String(words)); return false
}
const away = async () => { for (let i = 0; i < 3 && await page.locator('[role=dialog]').first().isVisible().catch(() => false); i++) { await page.keyboard.press('Escape'); await sleep(900) } }
const cy = (n) => page.locator(`[data-cy="${n}"]:visible`).first(), visible = (n) => cy(n).isVisible().catch(() => false)
const click = async (n, wait = 1500) => { const ok = await cy(n).click({ timeout: 8000 }).then(() => true, (e) => (say('could not press', n, String(e).split('\n')[0]), false)); if (ok) say('PRESS', n); await sleep(wait); return ok }
const until = async (test, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(700)) if (await test().catch(() => false)) return true; return false }
const bodyHas = (re) => async () => re.test(await page.evaluate(() => document.body.innerText))
const part = async (n, run) => { say(`== ${n}`); await away(); try { await run() } catch (e) { say(`FAILED ${n}:`, String(e?.stack ?? e).slice(0, 500)); screen(`failed-${n}`); await look(`failed-${n}`).catch(() => {}) } }
const closeBrowser = () => spawnSync(win ? 'taskkill' : 'pkill', win ? ['/IM', 'msedge.exe', '/F'] : ['-x', 'Safari'])
const front = async () => { await page.bringToFront().catch(() => {}); await sleep(800) }
const key = 'sk-proj-made-up-key-not-real-0000000000000000'
const standIn = (on) => { const d = win ? 'C:\\ProgramData\\OpenAI\\Codex' : '/etc/codex'; const text = on ? 'openai_base_url = "http://127.0.0.1:8765/v1"\n' : ''; if (win) { mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'config.toml'), text) } else spawnSync('sudo', ['sh', '-c', `mkdir -p ${d}; printf '%s' '${text.trim()}' > ${d}/config.toml`]) }
async function closeWindow() {
  if (win) spawnSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${app.pid}).CloseMainWindow()`]); else spawnSync('osascript', ['-e', 'tell application "System Events" to tell process "BroCrew" to click (first button of window 1 whose subrole is "AXCloseButton")'])
}
/** No page of a provider can open: their names lead back to this machine. Without that, nothing that opens one is pressed. */
const blocked = async () => { if (process.env.MAY_BLOCK !== '1') return false; const names = 'claude.ai claude.com platform.claude.com console.anthropic.com api.anthropic.com auth.openai.com chatgpt.com api.openai.com'; const f = win ? 'C:\\Windows\\System32\\drivers\\etc\\hosts' : '/etc/hosts'; if (win) appendFileSync(f, `\r\n127.0.0.1 ${names}\r\n`); else spawnSync('sudo', ['sh', '-c', `echo '127.0.0.1 ${names}' >> ${f}; dscacheutil -flushcache; killall -HUP mDNSResponder`]); if (win) spawnSync('ipconfig', ['/flushdns']); await sleep(2500); const r = spawnSync('curl', ['-sS', '-m', '6', '-o', win ? 'NUL' : '/dev/null', '-w', '%{http_code}', 'https://claude.ai/login'], { encoding: 'utf8' }); say('a real sign-in page can be reached:', r.stdout !== '000', r.stdout); return r.stdout === '000' }
const write = async (t, n, wait = 3000) => { await page.fill('[data-cy="prompt-input"]:visible', t); await click('send-prompt', wait); await look(n) }
const asks = () => page.locator('[data-cy="permission-card"]:has([data-cy="permission-deny"]):visible').first().isVisible().catch(() => false)
const answers = async (n, how = 'permission-allow') => { for (let i = 0; i < 12 && !(await asks()); i++) await sleep(1000); if (!(await asks())) { say(`${n}: no question came`); return false } await look(`${n}-question`); await click(how, 4000); return true }
const pick = async (which) => { await cy('model-picker-face').click({ timeout: 6000 }).catch(async () => { await cy('card-run-model').click({ timeout: 6000 }) }); await sleep(4000); const got = await page.evaluate((w) => { const r = [...document.querySelectorAll('[data-cy=model-picker-row]')].find((x) => new RegExp(w, 'i').test(x.innerText)); (r?.querySelector('input') ?? r)?.click(); return r?.innerText?.replace(/\s+/g, ' ') ?? 'NONE of ' + [...document.querySelectorAll('[data-cy=model-picker-row]')].map((x) => x.innerText).join(', ') }, which); say('picked', got); await sleep(1500); if (await visible('model-picker-effort')) await cy('model-picker-effort').click().catch(() => {}); await sleep(700); if (await visible('model-picker-take')) await cy('model-picker-take').click().catch(() => {}); await sleep(2500) }
const quitApp = async () => { await browser.close().catch(() => {}); if (win) spawnSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${app.pid}).CloseMainWindow()`]); else if (process.env.MAY_BLOCK === '1') spawnSync('osascript', ['-l', 'JavaScript', 'walk/quit.js']); else app.kill('SIGTERM'); for (const end = Date.now() + 40_000; app.exitCode === null && app.signalCode === null && Date.now() < end; ) await sleep(300); say('quit by itself:', app.exitCode !== null || app.signalCode !== null); if (app.exitCode === null && app.signalCode === null) { if (win) spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F']); else app.kill('SIGKILL') } await sleep(4000) }
const keyOf = async (key, n) => { if (await visible('provider-key-replace')) await click('provider-key-replace'); else if (!(await press(/\+ API key|Use an API key/i))) return say('no way to give a key'); await look(`${n}-sheet`); await page.fill('[data-cy="provider-key-input"]:visible', key); await click('connection-key-save', 2500); await look(`${n}-checking`); await until(async () => !(await bodyHas(/Saving…|Checking…/)()), 60_000); await sleep(2000); await look(n) }
// A made-up shop for the agent's Chrome.
const site = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<title>Made-up ${q.url}</title><h1>Made-up page ${q.url}</h1>`) })
await new Promise((r) => site.listen(8799, '127.0.0.1', r))
const card = (id, n) => page.locator(`[data-plugin="${id}"] [data-cy="${n}"]:visible`).first()
const cardText = async (id) => (await page.locator(`[data-plugin="${id}"]`).first().innerText().catch(() => '(no card)')).replace(/\s+/g, ' ')
const inPlugin = async (body) => { const p = await pluginPage(port); try { return await p.evaluate(body) } finally { p.close() } }
/** The plugin's own page, as words. It is a view of its own, so its picture is one of the whole screen. */
const own = async (n) => { screen(n); say(`PAGE ${n}:`, await inPlugin(`await new Promise(r=>setTimeout(r,800)); return document.body.innerText.replace(/\\s+/g,' ').slice(0,1200)`).catch((e) => `(${e.message})`)) }
const plugins = async () => { for (let i = 0; i < 4 && await visible('plugin-close'); i++) await click('plugin-close', 1000); await click('rail-settings'); await click('settings-tab-plugins', 2500); await until(async () => (await page.locator('[data-plugin]').count()) >= 3, 40_000) }
const open = async (id) => { if (!(await visible('plugin-configuration'))) { await plugins(); await card(id, 'plugin-configure').click({ timeout: 15_000 }) } await sleep(3500) }
const install = async (id) => {
  await plugins(); say(`CARD ${id} before:`, await cardText(id)); await card(id, 'plugin-review-install').click({ timeout: 15_000 }); await page.waitForSelector(`[data-plugin="${id}"] [data-cy="plugin-review-confirm"]:not(:disabled)`, { timeout: 180_000 })
  say(`ASKS ${id}:`, await cardText(id)); await look(`${id}-asks`); if (await card(id, 'plugin-review-details').isVisible().catch(() => false)) { await card(id, 'plugin-review-details').click().catch(() => {}); await sleep(700); say(`DETAILS ${id}:`, await cardText(id)); await look(`${id}-details`) }
  const t = Date.now(); await card(id, 'plugin-review-confirm').click()
  // Only the window is watched: asking the app for its list would cancel the consent just given.
  await until(async () => await visible('plugin-configuration') || /Running/.test(await cardText(id)), 240_000); await sleep(3500); say(`INSTALLED ${id} in ${Math.round((Date.now() - t) / 1000)} s; its page opened by itself:`, await visible('plugin-configuration')); await own(`${id}-page`)
}
const provider = process.env.PROVIDER, claude = provider === 'claude', other = join(homedir(), 'made-up-other'); mkdirSync(other, { recursive: true }); for (const f of 'abc') writeFileSync(join(other, `${f}.txt`), `outside ${f}\n`)
const log = () => { try { return readFileSync(process.env.MOCK_LOG, 'utf8') } catch { return '' } }
const at = (p) => ({ profile: 'shop', url: `http://127.0.0.1:8799/${p}` })
let fresh = true
const again = async () => { fresh = true }
/** Presses the button at its left edge: "Jump to latest" can lie over its middle. */
const answerIt = async (n) => { const b = cy(n); await b.scrollIntoViewIfNeeded(); await sleep(300); const q = await b.boundingBox(); await page.mouse.click(q.x + 24, q.y + q.height / 2); await sleep(900); if (await cy(n).isVisible().catch(() => false) && await asks()) { say('pressing again'); await b.evaluate((e) => e.click()); await sleep(800) } }
/** One tool call. Says whether a question came, what it said, and what the tool answered. */
const step = async (what, tool, args, answer = 'permission-allow') => {
  for (let i = 0; i < 4 && await visible('plugin-close'); i++) await click('plugin-close', 1000)
  const from = log().length
  if (fresh) { await click('new-conversation', 3000); if (await visible('choose-ask')) await click('choose-ask') }
  await page.fill('[data-cy="prompt-input"]:visible', `CALL ${tool} ${JSON.stringify(args)}`)
  if (fresh && !/sonnet|astra/i.test(await cy('model-picker-face').innerText().catch(() => ''))) await pick(claude ? 'sonnet' : 'Astra')
  fresh = false; await click('send-prompt', 1500)
  let asked = null, said
  for (const until = Date.now() + 60_000; Date.now() < until; await sleep(400)) {
    said = /tool answered: (.*)/.exec(log().slice(from))?.[1]; if (said) break
    if (!asked && await asks()) { await sleep(600); asked = (await page.locator('[data-cy="permission-card"]:visible').last().innerText()).replace(/\s+/g, ' '); await look(what.replace(/\W+/g, '-')); const does = await page.evaluate(() => [...document.querySelectorAll('[data-cy^="permission-does-"]')].filter((e) => e.offsetHeight).map((e) => `${e.dataset.cy.slice(16)}: ${e.innerText.replace(/\s+/g, ' ')}`)); say(`CARD ${what}:`, asked.slice(0, 1100)); say(`DOES ${what}:`, does.join(' || ')); if (!(await visible(answer))) { say(`NOT OFFERED ${what}:`, answer); await answerIt('permission-allow') } else await answerIt(answer) }
  }
  await sleep(1500); say(`STEP ${what} |`, asked ? `ASKED, answered ${answer.slice(11)}` : 'DID NOT ASK', '|', (said ?? 'NO ANSWER').slice(0, 160)); if (!said) { await look(`${what.replace(/\W+/g, '-')}-stuck`); await page.keyboard.press('Escape'); await sleep(2000) }
}
const T = claude ? (t) => `mcp__plugin-chrome__${t}` : (t) => `chrome.${t}`
const kept = async (n) => { await click('rail-settings'); await click('settings-tab-providers'); await click(`provider-tile-${provider}`); await click('provider-details', 2500); await cy('kept-rules').scrollIntoViewIfNeeded().catch(() => {}); await look(`kept-${n}`); say(`KEPT ${n}:`, (await cy('kept-rules').innerText().catch(() => 'none shown')).replace(/\s+/g, ' ').slice(0, 700)) }
const restart = async () => { await quitApp(); await start('again'); fresh = true }
try {
  await start('first-start')
  await part('setup', async () => {
    if (claude) { await click('rail-settings'); await click('settings-tab-providers'); await click('provider-tile-claude'); if (await visible('install-program')) { await click('install-program', 1500); await until(bodyHas(/Anthropic.s installer/), 300_000); await sleep(3000) } if (!(await blocked())) throw new Error('a real page could open'); await keyOf('sk-ant-fictional-walk-0000000000000000', 'key'); await page.keyboard.press('Escape'); await sleep(1000) }
    else { standIn(true); say('key', JSON.stringify(await page.evaluate(() => window.api.runtime.setApiKey({ provider: 'codex', key: 'sk-fictional-walk-not-a-real-key' })).catch((e) => String(e)))); await sleep(4000); await page.reload().catch(() => {}); await sleep(6000) }
    await install('chrome'); await inPlugin(`const n=document.getElementById('name'); n.value='shop'; document.getElementById('create').requestSubmit()`); await sleep(4000); await click('plugin-close', 1000)
  })
  if (!claude) await part('always', async () => {
    await step('open page a', T('open_tab'), at('a'), 'permission-allow_always'); await step('open page b', T('open_tab'), at('b')); await step('another tool', T('list_tabs'), {}, claude ? 'permission-allow_for_session' : 'permission-allow_all_for_session'); await step('another tool again', T('list_tabs'), {})
    await kept('after'); await again(); await page.keyboard.press('Escape'); await step('new conversation, page c', T('open_tab'), at('c')); await step('new conversation, another tool', T('list_tabs'), {})
    await restart(); await step('after a restart, page d', T('open_tab'), at('d'))
  })
  if (claude) await part('files', async () => {
    await again(); await step('write a new file', 'Write', { file_path: 'notes.txt', content: 'one\n' }); await step('edit a file', 'Edit', { file_path: 'notes.txt', old_string: 'one', new_string: 'two' }, 'permission-allow_for_session'); await step('write another file', 'Write', { file_path: 'more.txt', content: 'x' })
    await again(); await step('read outside a', 'Read', { file_path: join(other, 'a.txt') }, 'permission-allow_for_session'); await step('read outside b', 'Read', { file_path: join(other, 'b.txt') }); await step('edit outside', 'Write', { file_path: join(other, 'new.txt'), content: 'x' })
  })
  if (!claude) await part('remove', async () => { await kept('before-removing'); const b = page.locator('[data-cy="kept-rules"] button:visible').filter({ hasText: /Remove/ }).first(); await b.click({ timeout: 6000 }).catch((e) => say('no Remove', String(e).split('\n')[0])); await sleep(1500); await press(/^\s*Remove\s*$/i, 2500); await kept('removed'); await page.keyboard.press('Escape'); await restart(); await step('after removing, page e', T('open_tab'), at('e')) })
} catch (e) { say('FAILED', e?.stack ?? String(e)); screen('failed'); process.exitCode = 1 }
if (win) spawnSync('taskkill', ['/PID', String(app?.pid), '/T', '/F']); else app?.kill('SIGKILL')
process.exit()
