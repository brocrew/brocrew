// The ElevenLabs speak tool in the packaged app: played, waited, failed, stopped, closed. Made-up data only.
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { pluginPage } from '../scripts/gates/plugin-packaged/cdp.mjs'
import { askTheAppToClose } from '../scripts/lib/windows-close.mjs'
const win = process.platform === 'win32', out = process.env.OUT, exe = process.env.APP_EXE
mkdirSync(out, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const say = (...a) => { const l = `WALK ${new Date().toISOString().slice(11, 23)} ${a.join(' ')}`; console.log(l); appendFileSync(join(out, 'walk.log'), l + '\n') }
let app, port, browser, page, shot = 0
const picture = async (n) => { await page.screenshot({ path: join(out, `${String(++shot).padStart(2, '0')}-${n}.png`), timeout: 10_000 }).catch(() => {}) }

// Which players run, sampled a few times a second. Program names only on the Mac.
const root = win ? join(process.env.APPDATA, '@brobot2') : join(homedir(), 'Library/Application Support/@brobot2')
function playing(dir = root, depth = 0) {
  try { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.name === 'playing.mp3') return statSync(p).size; if (e.isDirectory() && depth < 6 && !/Cache|node_modules|profiles|runtime/.test(e.name)) { const f = playing(p, depth + 1); if (f !== undefined) return f } } } catch {}
}
let live = new Map(), most = 0
const players = []
function sample(pids) {
  const now = Date.now()
  for (const pid of pids) if (!live.has(pid)) { const size = playing(); const p = { pid, from: now, seconds: size === undefined ? '?' : Math.round(size / 16000) }; live.set(pid, p); players.push(p); say(`PLAYER ${pid} starts, file of ${p.seconds} s`) }
  for (const [pid, p] of live) if (!pids.includes(pid)) { live.delete(pid); p.to = now; say(`PLAYER ${pid} gone after ${((now - p.from) / 1000).toFixed(1)} s`) }
  if (pids.length > most) { most = pids.length; say(`PLAYERS AT ONCE: ${most}`) }
}
let sampler
if (win) {
  sampler = spawn('powershell', ['-NoProfile', '-Command', `while ($true) { $p = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*-STA*-EncodedCommand*' -and $_.ProcessId -ne $PID } | ForEach-Object { $_.ProcessId }); [Console]::Out.WriteLine('P ' + ($p -join ',')); [Console]::Out.Flush(); Start-Sleep -Milliseconds 250 }`])
  let rest = ''; sampler.stdout.on('data', (c) => { rest += c; const lines = rest.split('\n'); rest = lines.pop(); for (const l of lines) if (l.startsWith('P')) sample(l.slice(2).trim().split(',').filter(Boolean)) })
} else sampler = setInterval(() => sample(spawnSync('ps', ['-axo', 'pid=,ucomm='], { encoding: 'utf8' }).stdout.split('\n').filter((l) => / afplay$/.test(l)).map((l) => l.trim().split(' ')[0])), 250)

async function start() {
  port = 9300 + Math.floor(Math.random() * 500)
  app = spawn(exe, [`--remote-debugging-port=${port}`, ...(win ? [] : ['--use-mock-keychain'])], { stdio: 'ignore', env: { ...process.env, ANTHROPIC_BASE_URL: 'http://127.0.0.1:8765', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } })
  app.on('exit', (c, s) => say('app ended', c, s))
  for (const until = Date.now() + 120_000; ; ) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break } catch (e) { if (Date.now() > until) throw e; await sleep(700) } }
  for (const until = Date.now() + 60_000; ; ) { page = browser.contexts().flatMap((c) => c.pages()).find((p) => !/^(devtools|brocrew-plugin|about:blank)/.test(p.url()) && p.url() !== ''); if (page) break; if (Date.now() > until) throw new Error('no window'); await sleep(400) }
  await page.waitForSelector('[data-cy="new-conversation"]', { timeout: 90_000 }); await sleep(5000)
}
const cy = (n) => page.locator(`[data-cy="${n}"]:visible`).first(), visible = (n) => cy(n).isVisible().catch(() => false)
const click = async (n, wait = 1200) => { const ok = await cy(n).click({ timeout: 10_000 }).then(() => true, (e) => (say('could not press', n, String(e).split('\n')[0]), false)); await sleep(wait); return ok }
const until = async (test, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) if (await test().catch(() => false)) return true; return false }
const bodyHas = (re) => async () => re.test(await page.evaluate(() => document.body.innerText))
async function press(words, wait = 1500) {
  const all = page.locator('button,a[href],[role=menuitem],label,summary').filter({ hasText: words })
  for (let i = 0; i < await all.count(); i++) if (await all.nth(i).click({ timeout: 3000 }).then(() => true, () => false)) { await sleep(wait); return true }
  say('nothing to press for', String(words)); return false
}
const closeViews = async () => { for (let i = 0; i < 4 && await visible('plugin-close'); i++) await click('plugin-close', 800); if (await visible('setup-close')) await click('setup-close', 800) }
const log = () => { try { return readFileSync(join(out, 'standin.log'), 'utf8') } catch { return '' } }
/** The first line of the stand-in's record with these words, waited for. */
async function record(words, ms = 420_000) {
  let line
  await until(async () => !!(line = log().split('\n').find((l) => l.includes(words))), ms)
  if (!line) { say('NEVER CAME:', words); await picture('never'); return }
  say('READ', line.slice(25)); return line
}
const sessions = () => page.evaluate(() => [...document.querySelectorAll('[data-cy^="open-session-"]')].map((e) => e.dataset.cy))
async function allow() { for (let i = 0; i < 16; i++) { if (await visible('permission-allow')) return click('permission-allow', 500); await sleep(500) } }
async function pick(which) {
  if (which.test(await cy('model-picker-face').innerText().catch(() => ''))) return
  await cy('model-picker-face').click({ timeout: 6000 }); await sleep(3000)
  const got = await page.evaluate((w) => { const rows = [...document.querySelectorAll('[data-cy=model-picker-row]')]; const r = rows.find((x) => new RegExp(w, 'i').test(x.innerText)); (r?.querySelector('input') ?? r)?.click(); return r?.innerText?.replace(/\s+/g, ' ') ?? 'NONE of ' + rows.map((x) => x.innerText).join(', ') }, which.source)
  say('picked', got); await sleep(1000); if (await visible('model-picker-effort')) await cy('model-picker-effort').click().catch(() => {}); await sleep(500); if (await visible('model-picker-take')) await cy('model-picker-take').click().catch(() => {}); await sleep(1500)
}
const models = { codex: /gpt/, claude: /sonnet/ }
/** A new conversation, so another agent. Returns how to open it again. */
async function agent(provider, words) {
  await closeViews(); await click('new-conversation', 1500)
  const before = await sessions()
  await page.fill('[data-cy="prompt-input"]:visible', words); await pick(models[provider]); if (await visible('choose-ask')) await click('choose-ask', 300)
  await click('send-prompt', 1000); await allow()
  const id = (await sessions()).find((s) => !before.includes(s)); if (!id) say('no new conversation in the list for', words)
  return { id, provider, words }
}
const speak = (provider, text) => agent(provider, `CALL speak ${JSON.stringify({ text })}`)
const open = async (a) => { await closeViews(); await page.locator(`[data-cy="${a.id}"]`).first().click({ timeout: 10_000 }); await sleep(1200) }
async function stop(a, why) { await open(a); await picture(`before-stop-${why}`); say(`PRESS STOP (${why})`, a.words); await click('interrupt-session', 1500); await picture(`after-stop-${why}`) }
async function report(a, name) { await open(a); await page.fill('[data-cy="prompt-input"]:visible', `REPORT ${name}`); await click('send-prompt', 1000); await record(`[${name}] ::`, 120_000) }
const answer = (a, text) => record(`ANSWER ${a.provider} [${text}]`)
const window_ = async (n) => { say(`WINDOW ${n}:`, (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(-500)); await picture(n) }
const part = async (n, run) => { say(`== ${n}`); try { await run() } catch (e) { say(`FAILED ${n}:`, String(e?.stack ?? e).slice(0, 700)); await picture(`failed-${n}`); process.exitCode = 1 } }
const idle = () => until(async () => live.size === 0, 300_000)

async function cases(p) {
  await part(`${p} 1 played`, async () => { const a = await speak(p, `tone 8 ${p}-one`); await answer(a, `tone 8 ${p}-one`); await window_(`${p}-played`) })
  await part(`${p} 2 waited`, async () => {
    await idle(); const a = await speak(p, `tone 130 ${p}-long`); await until(async () => live.size > 0, 30_000)
    const t = Date.now(); const b = await speak(p, `tone 6 ${p}-behind`)
    await answer(b, `tone 6 ${p}-behind`); say(`the second call was answered after ${((Date.now() - t) / 1000).toFixed(0)} s`); await window_(`${p}-waited`); await answer(a, `tone 130 ${p}-long`)
  })
  await part(`${p} 3 failed`, async () => { await idle(); const a = await speak(p, `garbage ${p}`); await answer(a, `garbage ${p}`); await window_(`${p}-failed`) })
  await part(`${p} 4 stopped`, async () => {
    await idle(); const a = await speak(p, `tone 60 ${p}-playing`); await until(async () => live.size > 0, 30_000)
    const b = await speak(p, `tone 50 ${p}-waiting`); const c = await speak(p, `tone 7 ${p}-next`); await sleep(2000)
    const had = players.length; await stop(b, 'waiting'); await sleep(3000); say(`after stopping the waiting one: players running ${live.size}, new players ${players.length - had}`)
    await stop(a, 'playing'); await sleep(3000); say(`after stopping the playing one: running ${[...live.values()].map((x) => x.seconds + ' s')}`)
    await answer(c, `tone 7 ${p}-next`); await report(a, `${p}-stopped-playing`); await report(b, `${p}-stopped-waiting`)
  })
}
async function claudeReady() {
  await closeViews(); await click('rail-settings'); await click('settings-tab-providers'); await click('provider-tile-claude')
  if (await visible('install-program')) { await click('install-program'); say('Claude Code installed:', await until(bodyHas(/Anthropic.s installer/), 300_000)); await sleep(3000) }
  const names = 'claude.ai claude.com platform.claude.com console.anthropic.com api.anthropic.com downloads.claude.ai'
  if (win) appendFileSync('C:\\Windows\\System32\\drivers\\etc\\hosts', `\r\n127.0.0.1 ${names}\r\n`); else spawnSync('sudo', ['sh', '-c', `echo '127.0.0.1 ${names}' >> /etc/hosts; dscacheutil -flushcache; killall -HUP mDNSResponder`])
  if (win) spawnSync('ipconfig', ['/flushdns'])
  if (await visible('provider-key-replace')) await click('provider-key-replace'); else await press(/\+ API key|Use an API key/i)
  await page.fill('[data-cy="provider-key-input"]:visible', 'sk-ant-fictional-walk-0000000000000000'); await click('connection-key-save', 3000); await sleep(5000); await picture('claude-key'); await page.keyboard.press('Escape')
}
const card = (id, n) => page.locator(`[data-plugin="${id}"] [data-cy="${n}"]:visible`).first()
const cardText = async () => (await page.locator('[data-plugin="elevenlabs"]').first().innerText().catch(() => '(no card)')).replace(/\s+/g, ' ')
const plugins = async () => { await closeViews(); await click('rail-settings'); await click('settings-tab-plugins', 2000); await until(async () => (await page.locator('[data-plugin="elevenlabs"]').count()) > 0, 40_000) }
async function install() {
  await plugins(); await card('elevenlabs', 'plugin-review-install').click({ timeout: 15_000 })
  await page.waitForSelector('[data-plugin="elevenlabs"] [data-cy="plugin-review-confirm"]:not(:disabled)', { timeout: 180_000 }); await card('elevenlabs', 'plugin-review-confirm').click()
  await until(async () => await visible('plugin-configuration') || /Running/.test(await cardText()), 240_000); await sleep(4000)
  if (!(await visible('plugin-configuration'))) { await card('elevenlabs', 'plugin-configure').click(); await sleep(4000) }
  const p = await pluginPage(port); try { await p.evaluate(`document.getElementById('key').value='sk_madeup0000000000000000000000000000000000000000'; document.getElementById('key-form').requestSubmit(); await new Promise(r=>setTimeout(r,6000))`); say('PAGE', await p.evaluate(`return document.body.innerText.replace(/\\s+/g,' ').slice(0,500)`)) } finally { p.close() }
  await closeViews(); say('installed:', await cardText().catch(() => ''))
}
async function quit() {
  const at = Date.now(); await browser.close().catch(() => {})
  if (win) askTheAppToClose(app.pid); else spawnSync('osascript', ['-l', 'JavaScript', 'walk/quit.js'])
  for (const end = Date.now() + 90_000; app.exitCode === null && app.signalCode === null && Date.now() < end; ) await sleep(200)
  const gone = app.exitCode !== null || app.signalCode !== null
  say(`CLOSED by itself: ${gone}, ${((Date.now() - at) / 1000).toFixed(1)} s`)
  if (!gone) { process.exitCode = 1; if (win) spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F']); else app.kill('SIGKILL') }
  await sleep(5000)
  const names = spawnSync(win ? 'tasklist' : 'ps', win ? ['/FO', 'CSV', '/NH'] : ['-axo', 'ucomm='], { encoding: 'utf8' }).stdout.split('\n').map((l) => (win ? l.split('","')[0].replace('"', '') : l.trim())).filter((x) => /brocrew|^node|afplay|codex|claude/i.test(x))
  say(`left 5 s later: players ${live.size}; programs ${names.join(' ') || 'none'}`)
}
try {
  await start(); await picture('start')
  say('codex key', JSON.stringify(await page.evaluate(() => window.api.runtime.setApiKey({ provider: 'codex', key: 'sk-fictional-walk-not-a-real-key' })).catch((e) => String(e)))); await sleep(4000); await page.reload(); await sleep(6000)
  await part('install', install)
  await part('choose voice', async () => { const a = await agent('codex', 'CALL choose_voice {"voice_id":"v1"}'); await answer(a, 'choose_voice') })
  await cases('codex')
  await part('claude ready', claudeReady)
  await part('claude voice', async () => { const a = await agent('claude', 'CALL choose_voice {"voice_id":"v1"}'); await answer(a, 'choose_voice') })
  await cases('claude')
  await part('plugin restarted with one playing and one waiting', async () => {
    await idle(); const a = await speak('codex', 'tone 60 restart-playing'); await until(async () => live.size > 0, 30_000); const b = await speak('claude', 'tone 6 restart-waiting'); await sleep(3000)
    await plugins(); await picture('plugins-before-restart')
    if (!(await card('elevenlabs', 'plugin-restart').isVisible().catch(() => false))) return say('no restart button on the card:', await cardText())
    const t = Date.now(); await card('elevenlabs', 'plugin-restart').click(); await answer(a, 'tone 60 restart-playing'); await answer(b, 'tone 6 restart-waiting'); say(`both answered ${((Date.now() - t) / 1000).toFixed(1)} s after Restart`)
    await sleep(10_000)
  })
  await part('5 closing with a call waiting', async () => {
    await idle(); const a = await speak('codex', 'tone 60 close-playing'); await until(async () => live.size > 0, 30_000); const b = await speak('claude', 'tone 6 close-waiting'); await sleep(5000); await window_('before-closing')
    await quit(); await start(); await sleep(15_000); await picture('reopened'); say('players after reopening:', String(live.size))
    await report(a, 'closed-playing'); await window_('closed-playing'); await report(b, 'closed-waiting'); await window_('closed-waiting')
    const c = await speak('codex', 'tone 4 after-reopening'); await answer(c, 'tone 4 after-reopening')
    const d = await speak('codex', 'tone 40 idle-quit'); await until(async () => live.size > 0, 30_000); await quit()
  })
  say(`MOST PLAYERS AT ONCE: ${most}`)
  for (const p of players) say(`player ${p.pid}: ${p.seconds} s file, ${new Date(p.from).toISOString().slice(11, 23)} to ${p.to ? new Date(p.to).toISOString().slice(11, 23) : 'still running'}`)
} catch (e) { say('FAILED', String(e?.stack ?? e).slice(0, 900)); await picture('failed'); process.exitCode = 1 }
if (app && app.exitCode === null) { if (win) spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F']); else app.kill('SIGKILL') }
if (win) sampler.kill(); else clearInterval(sampler)
process.exit()
