// Dictation through the real ElevenLabs plugin against a made-up service, with a made-up voice as the microphone.
// usage: node drive.mjs <app folder> <work folder> <label>
// Everything lives in the work folder: its own user folder, login, app data and stand-in.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { madeJwt } from './standin.mjs'

const [app, work, label] = process.argv.slice(2)
const { chromium } = createRequire(join(process.env.TOOLS, 'package.json'))('playwright-core')
const home = join(work, 'home'), side = join(work, 'standin'), out = join(process.env.OUT, label)
const win = process.platform === 'win32'
const DATA = win ? join(home, 'AppData/Roaming/@brobot2/desktop') : join(home, 'Library/Application Support/@brobot2/desktop')
for (const one of [home, side, out, join(home, 'AppData/Roaming'), join(home, 'AppData/Local/Temp'), join(home, '.claude'), join(home, '.codex')]) fs.mkdirSync(one, { recursive: true })
const PROXY = 'http://127.0.0.1:19691', PORT = 9447
const env = win ? {
  // The whole environment without the runner's own things: with a short list PowerShell gets slow by itself.
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GITHUB|ACTIONS|RUNNER|GH_|INPUT|CI$|NODE_|TOOLS$|OUT$|CLAUDE_EXE$|PSModulePath$|ANTHROPIC|OPENAI|CODEX)/i.test(k))),
  Path: undefined, PATH: ['C:\\Windows\\System32', 'C:\\Windows', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0', 'C:\\Program Files\\Git\\cmd', 'C:\\Program Files\\Git\\bin'].join(';'),
  USERPROFILE: home, HOME: home, HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2),
  APPDATA: join(home, 'AppData\\Roaming'), LOCALAPPDATA: join(home, 'AppData\\Local'), TEMP: join(home, 'AppData\\Local\\Temp'), TMP: join(home, 'AppData\\Local\\Temp'),
  HTTPS_PROXY: PROXY, https_proxy: PROXY, HTTP_PROXY: PROXY, NO_PROXY: '127.0.0.1,localhost', NODE_EXTRA_CA_CERTS: join(side, 'ca.pem'), SSL_CERT_FILE: join(side, 'ca.pem'), CODEX_CA_CERTIFICATE: join(side, 'ca.pem'),
  BROCREW_QA: '1', BROCREW_SKIP_UPDATE_CHECK: '1', DISABLE_AUTOUPDATER: '1',
} : {
  HOME: home, CFFIXED_USER_HOME: home, USER: process.env.USER, TMPDIR: join(home, 'tmp'), LANG: 'en_US.UTF-8', PATH: `${home}/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin`,
  HTTPS_PROXY: PROXY, https_proxy: PROXY, HTTP_PROXY: PROXY, NO_PROXY: '127.0.0.1,localhost', NODE_EXTRA_CA_CERTS: join(side, 'ca.pem'), SSL_CERT_FILE: join(side, 'ca.pem'), CODEX_CA_CERTIFICATE: join(side, 'ca.pem'),
  BROCREW_QA: '1', BROCREW_SKIP_UPDATE_CHECK: '1', DISABLE_AUTOUPDATER: '1',
}
if (!win) fs.mkdirSync(join(home, 'tmp'), { recursive: true })
const t00 = Date.now()
const say = (...words) => { const line = `${((Date.now() - t00) / 1000).toFixed(1).padStart(7)} ${words.join(' ')}`; console.log(line); fs.appendFileSync(join(out, 'walk.txt'), line + '\n') }
const pause = (ms) => new Promise((r) => setTimeout(r, ms))


// The made-up logins, where each program keeps its own.
const KEYCHAIN = join(home, 'Library/Keychains/login.keychain-db'), ITEM = ['-a', process.env.USER ?? '', '-s', 'Claude Code-credentials']
const security = (...args) => execFileSync('security', args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
const LOGINS = { claude: join(home, '.claude/.credentials.json'), codex: join(DATA, 'provider-homes/default/brobot/codex/auth.json') }
const CODEX = [LOGINS.codex, join(DATA, 'provider-homes/codex-sign-ins/workspace/auth.json')]
const login = {
  claude(gen, seconds) {
    const made = JSON.stringify({ claudeAiOauth: { accessToken: `sk-ant-oat01-made-up-walk-${gen}-not-real`, refreshToken: `sk-ant-ort01-made-up-walk-${gen}-not-real`, expiresAt: Date.now() + seconds * 1000, scopes: ['user:inference', 'user:profile', 'user:sessions:claude_code', 'user:mcp_servers'], subscriptionType: 'max', rateLimitTier: 'default_claude_max_5x' } })
    if (win) return fs.writeFileSync(LOGINS.claude, made)
    try { security('delete-generic-password', ...ITEM, KEYCHAIN) } catch {}
    security('add-generic-password', '-A', ...ITEM, '-w', made, KEYCHAIN)
  },
  codex(gen, seconds) {
    const token = madeJwt(gen, seconds); for (const file of CODEX) fs.mkdirSync(dirname(file), { recursive: true })
    for (const file of CODEX) fs.writeFileSync(file, JSON.stringify({ auth_mode: 'chatgpt', OPENAI_API_KEY: null, tokens: { id_token: token, access_token: token, refresh_token: `rt-made-up-walk-${gen}-not-real`, account_id: 'made-up-walk-account' }, last_refresh: new Date().toISOString() }))
  },
}
const generation = {
  claude() { try { return Number(/oat01-made-up-walk-(\d+)-/.exec(win ? fs.readFileSync(LOGINS.claude, 'utf8') : security('find-generic-password', ...ITEM, '-w', KEYCHAIN))?.[1] ?? 0) } catch { return -1 } },
  codex() { return Math.max(...CODEX.map((file) => { try { return JSON.parse(Buffer.from(JSON.parse(fs.readFileSync(file, 'utf8')).tokens.access_token.split('.')[1], 'base64url')).made_up_gen } catch { return -1 } })) },
}
const steer = (name, value) => fs.writeFileSync(join(side, name), String(value))
const seen = () => fs.readFileSync(join(side, 'standin.log'), 'utf8').split('\n')
const last = { claude: 1, codex: 1 }
/** The login ends; `renewal` says what a renewal then gets: ok, offline, refused. Claude's also runs out by time. */
const dies = (who, renewal) => { steer(`renewal-${who}`, renewal); const g = generation[who](); last[who] = Math.max(last[who], g); if (who === 'claude') login.claude(g, -60); steer(`ended-${who}`, g) }
/** Signed in again somewhere on this computer. */
const signedIn = (who) => { last[who] = Math.max(last[who], generation[who]()) + 10; steer(`renewal-${who}`, 'ok'); login[who](last[who], 28800) }
let child, browser, page, shots = 0
const shot = async (name) => { const f = `${String(++shots).padStart(2, '0')}-${name}.png`; await page.screenshot({ path: join(out, f) }).catch(() => {}); return f }
async function open() {
  child = spawn(win ? join(app, 'BroCrew.exe') : join(app, 'Contents/MacOS/BroCrew'), [`--user-data-dir=${DATA}`, `--remote-debugging-port=${PORT}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', ...(win ? [] : ['--use-mock-keychain'])], { env, stdio: ['ignore', fs.openSync(join(out, 'app.log'), 'a'), fs.openSync(join(out, 'app.log'), 'a')] })
  for (let i = 0; i < 120; i++) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`); break } catch { await pause(500) } }
  for (let i = 0; i < 120 && !(page = browser.contexts()[0]?.pages().find((p) => p.url().startsWith('file:') || p.url().startsWith('app:'))); i++) await pause(250)
  await page.waitForFunction(() => window.api?.runtime !== undefined, null, { timeout: 60000 })
  await page.locator('[data-cy="rail-settings"]').first().waitFor({ timeout: 60000 })
}
async function quit() {
  await browser.newBrowserCDPSession().then((s) => s.send('Browser.close')).catch(() => {})
  for (let i = 0; i < 80 && child.exitCode === null; i++) await pause(250)
  if (child.exitCode === null) { say('  (had to be ended by its process number)'); win ? spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']) : child.kill('SIGKILL') }
  await pause(1500)
}

/** Everything about a sign-in that a person sees in the open conversation now, and whether it lines up with the message box. */
const look = () => page.evaluate(() => {
  const shown = (q) => [...document.querySelectorAll(q)].filter((e) => e.getClientRects().length > 0)
  const text = (q) => shown(q).map((e) => e.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const place = (e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.left)}+${Math.round(r.width)}` }
  const field = shown('.composer')[0]
  const said = text('[data-cy="transcript"]').join(' ')
  return {
    box: text('[data-cy="pane-sign-in"]'), serverBox: text('[data-cy="pane-server-sign-in"]'), card: text('[data-cy="card-sign-in"]'), bar: text('[data-cy="sign-in-superseded"]'),
    red: text('[data-cy="session-error"]'), notices: text('[data-cy="notice-error"], [data-cy="notice-warn"]').slice(-4), noticeButton: text('[data-cy="claude-sign-in-action"]'), waiting: text('[data-cy="queued-message"]'), failed: (said.match(/turn failed/g) ?? []).length,
    buttons: text('[data-cy="pane-sign-in"] button, [data-cy="card-sign-in"] button'),
    line: shown('[data-cy="pane-sign-in"] .sign-in-panel').map((e) => `${place(e)} against ${field ? place(field) : '?'}`), state: text('[data-cy="agent-standing"]'), said: said.slice(-420),
  }
})
const sees = async (name) => {
  const now = await look(); const boxes = now.box.length + now.serverBox.length
  say(`  SEES ${name}: ${boxes} box${boxes === 1 ? '' : 'es'} in the conversation, ${now.card.length} on the card, ${now.noticeButton.length} button in a notice, ${now.bar.length} "changed" bar, "turn failed" ${now.failed}x [${await shot(name)}]`)
  for (const k of ['box', 'serverBox', 'bar', 'red', 'notices', 'noticeButton', 'waiting', 'buttons', 'line']) if (now[k].length) say(`    ${k}: ${now[k].join(' | ').slice(0, 420)}`)
  return now
}
const make = (who, profileId) => page.evaluate(([w, p]) => window.api.runtime.createSession({ provider: w, connectionId: `${w}:sign-in`, model: w === 'codex' ? 'gpt-6.3-astra' : 'haiku', ...(w === 'codex' ? { reasoningEffort: 'low' } : {}), approvalMode: 'auto', ...(p ? { profileId: p } : {}) }).then((s) => ({ id: s.sessionId }), (e) => ({ no: String(e.message ?? e).replace(/^Error invoking remote method '[^']*': /, '').slice(0, 300) })), [who, profileId])
const show = async (id) => { await page.locator(`[data-cy="open-session-${id}"]`).first().click({ timeout: 15000 }); await page.locator('[data-cy="transcript"]').first().waitFor({ timeout: 20000 }); await pause(1500) }
/** Writes and sends as a person does; `behind`: it waits behind the turn that runs. */
const write = async (text, behind = false) => { await page.locator('[data-cy="prompt-input"]').first().fill(text); await page.locator(behind ? '[data-cy="queue-prompt"]' : '[data-cy="send-prompt"]').first().click({ timeout: 15000 }) }
const answered = async (tag, ms) => { const from = Date.now(); while (Date.now() - from < ms) { if (seen().some((l) => l.includes(` ANSWERING ${tag} `))) return ((Date.now() - from) / 1000).toFixed(1); await pause(250) } return null }
const times = (tag) => seen().filter((l) => l.includes(` ANSWERING ${tag} `)).length
const row = async (who) => { await page.locator('[data-cy="rail-settings"]').first().click(); await page.getByRole('tab', { name: 'Providers', exact: true }).click({ timeout: 15000 }); await page.locator(`[data-cy="provider-tile-${who}"]`).first().click({ timeout: 8000 }); await pause(4000); say(`  Settings, ${who}: ${(await page.locator(`[data-cy="provider-card"][data-provider="${who}"] [data-cy="connection-row"]`).allInnerTexts()).join(' | ').replace(/\s+/g, ' ')} [${await shot(`settings-${who}`)}]`) }
const log = () => { const f = join(DATA, 'logs/brocrew.log'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '' }
const moved = (from) => log().slice(from).split('\n').filter((l) => /idle conversations reopened/.test(l)).map((l) => l.replace(/^.*login was renewed; /, ''))
async function step(name, run) {
  say(`== ${name} (Claude login ${generation.claude()}, Codex login ${generation.codex()})`)
  try { await run() } catch (error) { say('  STEP FAILED', String(error).split('\n')[0].slice(0, 300)); say('  buttons here:', (await page.locator('button:visible').evaluateAll((l) => l.map((b) => `${b.dataset.cy ?? '-'}${b.disabled ? '(off)' : ''}`))).join(' ').slice(0, 700)); await shot('failed').catch(() => {}) }
}



const words = async (q = 'main') => (await page.locator(q).first().innerText().catch(() => `(no ${q})`)).replace(/\s+/g, ' ')
const until = async (f, ms) => { const from = Date.now(); while (Date.now() - from < ms) { if (await Promise.resolve(f()).catch(() => false)) return ((Date.now() - from) / 1000).toFixed(1) + ' s'; await pause(250) } return `NOT in ${ms / 1000} s` }
const here = async (name, n = 900) => say(`  ${name}: ${(await words()).slice(-n)} [${await shot(name.replace(/ /g, '-'))}]`)
const cy = (n) => page.locator(`[data-cy="${n}"]`).filter({ visible: true })
const press = async (n) => cy(n).first().click({ timeout: 8000 }).then(() => say('  pressed', n), (e) => say('  COULD NOT PRESS', n, String(e).split('\n')[0].slice(0, 120))).then(() => pause(700))
/** Every provider's card is on the page; only the chosen one is in front. */
const inCard = async (who, n) => page.locator(`[data-cy="provider-card"][data-provider="${who}"] [data-cy="${n}"]`).first().click({ timeout: 8000 }).then(() => say('  pressed', who, n), (e) => say('  COULD NOT PRESS', who, n, String(e).split('\n')[0].slice(0, 120))).then(() => pause(700))
const asked = () => ''.split('\n').filter((l) => /https?:/.test(l) && !/proof-that/.test(l))
const away = async () => { await page.evaluate(() => { document.hasFocus = () => false; window.dispatchEvent(new Event('blur')) }); await pause(700); await page.evaluate(() => { document.hasFocus = () => true; window.dispatchEvent(new Event('focus')) }) }
const settings = async (who) => { await press('rail-settings'); await pause(1200); await press(`provider-tile-${who}`); await pause(1200) }
const send = async (text) => { await cy('prompt-input').first().fill(text, { timeout: 10000 }); await pause(300); await (await cy('send-prompt').count() ? cy('send-prompt') : cy('queue-prompt')).first().click({ timeout: 8000 }) }
const said = async (re) => re.test(await words('[data-cy="transcript"]'))
/** Answers every question that comes, as a person who approves, until the words are there. Says how many and how long each took to come. */
const approveUntil = async (re, name, ms = 90000) => { const from = Date.now(); let n = 0; while (Date.now() - from < ms) { if (await said(/STAND-IN:/)) { say(`  ${name}: STOPPED: ${(await words('[data-cy="transcript"]')).slice(-300)}`); return } if (await said(re)) { say(`  ${name}: done after ${((Date.now() - from) / 1000).toFixed(1)} s and ${n} question(s)`); return } if (await cy('permission-allow').count()) { n++; const f = await shot(`${name}-question-${n}`.replace(/ /g, '-')); const card = await page.locator('[data-cy^="permission-card"], [data-cy="permission-request"], .permission').filter({ visible: true }).first().innerText().catch(() => ''); say(`  question ${n} after ${((Date.now() - from) / 1000).toFixed(1)} s: ${(card || (await words('[data-cy="transcript"]')).slice(-900)).replace(/\s+/g, ' ').slice(0, 1000)} [${f}]`); const box = await cy('permission-allow').first().evaluate((e) => { const r = e.getBoundingClientRect(), t = document.elementFromPoint(r.left + 20, r.top + 10); return r.top > 0 && r.bottom < innerHeight && !!t && e.contains(t) }); say(`    Approve is ${box ? 'in view' : 'OUT OF VIEW'}`); await cy('permission-allow').first().click({ timeout: 5000 }).catch((e) => say('    could not approve', String(e).slice(0, 100))); await pause(900) } await pause(250) } say(`  ${name}: NOT done in ${ms / 1000} s, ${n} question(s): ${(await words('[data-cy="transcript"]')).slice(-500)} [${await shot(name.replace(/ /g, '-') + '-stuck')}]`) }
for (const who of ['claude', 'codex']) { steer(`ended-${who}`, 0); steer(`renewal-${who}`, 'ok'); steer(`slow-${who}`, 0) }


const HERE = dirname(process.argv[1]), SERVICE = join(work, 'service'), SHARED = dirname(DATA)
fs.mkdirSync(SERVICE, { recursive: true })
let service
const startService = async () => { service = spawn(process.execPath, [join(HERE, 'standin-elevenlabs.mjs'), SERVICE, '8777'], { stdio: 'inherit' }); await pause(1500) }
const stopService = async () => { service.kill(); await pause(1000) }
const mode = (m) => fs.writeFileSync(join(SERVICE, 'mode'), m)
const heard = () => { try { return fs.readFileSync(join(SERVICE, 'standin.log'), 'utf8').trim().split('\n').filter(Boolean) } catch { return [] } }
const files = () => { const f = join(DATA, 'dictation'); return fs.existsSync(f) ? fs.readdirSync(f, { recursive: true }).length : 0 }
/** A plugin's own page is a view of its own: asked over the browser's list of views, not through the window. */
const inPluginPage = async (expression) => {
  for (const one of await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) {
    const value = await new Promise((done) => {
      const ws = new WebSocket(one.webSocketDebuggerUrl), over = (v) => { clearTimeout(t); try { ws.close() } catch {} ; done(v) }, t = setTimeout(() => over(undefined), 5000)
      ws.onerror = () => over(undefined); ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `document.querySelector('#key-form') ? (${expression}) : undefined`, returnByValue: true, awaitPromise: true } }))
      ws.onmessage = (m) => { const a = JSON.parse(m.data); if (a.id === 1) over(a.result?.result?.value) }
    })
    if (value !== undefined) return value
  }
}
const pageThere = async (ms = 30000) => until(async () => (await inPluginPage('true')) === true, ms)
const saveKey = async () => {
  say('  the plugin page:', await pageThere()); say('  it says before:', await inPluginPage(`document.querySelector('#key-status').innerText`))
  await inPluginPage(`(document.querySelector('#key').value = 'made-up-key', document.querySelector('#key-form').requestSubmit(), true)`)
  say('  the key is there:', await until(async () => /Works|Saved/i.test(await inPluginPage(`document.querySelector('#key-result').innerText + document.querySelector('#key-status').innerText`)), 20000)); say('  it says after:', await inPluginPage(`document.querySelector('#key-status').innerText + ' | ' + document.querySelector('#key-result').innerText`)); await shot('key-saved')
}
/** An installed plugin opens its page by itself; "Done" leads back to the list. */
const donePage = async () => { if (await cy('plugin-close').count()) await press('plugin-close') }
const installed = async (its) => { say('  its page or its card after', await until(async () => (await cy('plugin-close').count()) > 0 || /Running/.test(await its('plugin-state').innerText({ timeout: 500 })), 120000)); await pause(1500); await donePage(); say('  running after', await until(async () => /Running/.test(await its('plugin-state').innerText({ timeout: 500 })), 60000), `[${await shot('installed')}]`) }
const tab = async (name) => { await press('rail-settings'); await pause(600); await page.getByRole('tab', { name, exact: true }).click({ timeout: 8000 }); await pause(1200); await donePage() }
const text = async (n) => ((await cy(n).allInnerTexts().catch(() => [])).join(' | ') || '(not there)').replace(/\s+/g, ' ')
const who = async () => { const b = cy('dictation-who'); return (await b.count()) ? `, beside it "${(await b.first().innerText()).trim()}"${(await b.first().isDisabled()) ? ' (locked)' : ''}` : ', nothing beside it' }
const mic = async () => { const b = cy('voice-mic'); return (await b.count()) ? `there${(await b.first().isDisabled()) ? ', greyed out' : ''}, "${await b.first().getAttribute('title')}"${await who()}` : 'not there' }
const boxText = () => cy('prompt-input').first().inputValue().catch(() => '(no box)')
const plugin = (n) => page.locator(`[data-plugin="elevenlabs"] [data-cy="${n}"]`).first()
const open_ = async () => { await (await cy('dictation-who').count() ? cy('dictation-who') : cy('voice-mic')).first().click({ timeout: 5000 }); await pause(900); return (await cy('dictation-menu').count()) > 0 }
/** Opens the menu as a person does. Only where there is one to open: with one choice made, the microphone would record. */
const menu = async (name) => {
  if (!(await cy('dictation-who').count()) && !(win && (await cy('voice-mic').first().getAttribute('title')) === 'Dictate')) return say(`  menu, ${name}: none, just the microphone`)
  const there = await open_(); const at = there && await cy('dictation-menu').first().evaluate((e) => { const m = e.getBoundingClientRect(), b = document.querySelector('[data-cy="voice-mic"]').getBoundingClientRect(); return `${m.bottom <= b.top ? 'above the microphone' : 'NOT ABOVE'}, ${m.left >= 0 && m.right <= innerWidth && m.top >= 0 ? 'whole' : 'CUT OFF'}` })
  const marked = await page.locator('[data-cy="dictation-menu"] [aria-pressed="true"]').evaluateAll((l) => l.map((e) => e.dataset.cy)); say(`  menu, ${name}: ${there ? 'open, ' + at : 'DID NOT OPEN'}: ${await text('dictation-menu')}; marked ${marked.join(',') || 'nothing'}; status ${await status()} [${await shot(`menu-${name}`.replace(/ /g, '-'))}]`)
  await page.keyboard.press('Escape'); await pause(300)
}
const choose = async (id) => { if (!(await open_())) say('  THE MENU DID NOT OPEN'); await press(`dictation-choose-${id}`); await pause(500); say(`  chosen: microphone ${await mic()} [${await shot(`chosen-${id}`)}]`) }
const box = async (name) => { await press('new-conversation'); await cy('prompt-input').first().waitFor({ timeout: 15000 }); await pause(600); say(`  message box, ${name}: microphone ${await mic()} [${await shot(`box-${name}`.replace(/ /g, '-'))}]`) }
const status = async () => (await text('voice-status'))
const listening = async () => /Listening/.test(await page.locator('[data-cy="voice-status"]').first().textContent())
const real = (cmd, ...args) => { const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 20000 }); return `${r.status} ${(r.stdout + r.stderr).trim().replace(/\s+/g, ' ').slice(0, 200)}` }
/** macOS' own question for the microphone, answered as a person would; this machine is thrown away. */
const answerTheMac = async () => {
  const f = `mac-asks-${++shots}.png`; real('screencapture', '-x', join(out, f)); say(`  not listening yet, status "${await status()}", microphone ${await mic()} [${f}]`)
  for (const b of ['Allow', 'OK']) say(`  answering "${b}":`, real('osascript', '-e', `tell application "System Events" to tell process "UserNotificationCenter" to click button "${b}" of window 1`))
  if (!(await until(listening, 6000)).startsWith('NOT')) return say('  listening once it was allowed')
  await press('voice-cancel'); const id = execFileSync('plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(app, 'Contents/Info.plist')], { encoding: 'utf8' }).trim()
  const sql = `INSERT OR REPLACE INTO access(service,client,client_type,auth_value,auth_reason,auth_version,flags) VALUES('kTCCServiceMicrophone','${id}',0,2,2,1,0)`
  for (const db of [join(process.env.HOME, 'Library/Application Support/com.apple.TCC/TCC.db'), '/Library/Application Support/com.apple.TCC/TCC.db']) say('  allowed by hand:', real('sudo', 'sqlite3', db, sql))
  real('sudo', 'killall', 'tccd'); await pause(2000); await press('voice-mic'); say('  then recording begins:', await until(listening, 10000))
}
/** Speaks for so long, as a person does: press, speak, press. */
const speak = async (ms = 3500) => {
  await press('voice-mic'); const began = await until(listening, win ? 15000 : 8000); say('  recording begins:', began); if (!win && began.startsWith('NOT')) await answerTheMac()
  await pause(ms); await cy('voice-mic').first().click({ timeout: 5000 }); await pause(250); say('  after Stop:', await status(), '| microphone', await mic())
}
const settled = async (name, ms = 30000) => { const t = await until(async () => (await cy('voice-status').count()) === 0, ms); say(`  ${name}: settled ${t}; notice "${await text('recording-kept')}"; box "${await boxText()}"; microphone ${await mic()}; files left ${files()} [${await shot(name.replace(/ /g, '-'))}]`) }
const fix = async (label) => { await page.locator('[data-cy="notice-fix"]').filter({ visible: true, hasText: label }).first().click({ timeout: 5000 }).then(() => say(`  pressed "${label}"`), (e) => say(`  COULD NOT PRESS "${label}"`, String(e).split('\n')[0].slice(0, 100))); await pause(400) }
const clear = async () => { await cy('prompt-input').first().fill(''); await pause(200) }

let two = []
const SMALL = [720, 480]
/** Changing between two conversations: from the press until the other message box stands there. */
const changing = async (name) => {
  if (two.length < 2) return say('  no two conversations to change between')
  const took = await page.evaluate(async (ids) => { const out = []; for (let i = 0; i < 31; i++) { const was = document.querySelector('[data-cy="prompt-input"]'), t = performance.now(); document.querySelector(`[data-cy="open-session-${ids[i % 2]}"]`).click(); for (;;) { await new Promise((n) => requestAnimationFrame(n)); const now = document.querySelector('[data-cy="prompt-input"]'); if ((now && now !== was) || performance.now() - t > 5000) break } out.push(performance.now() - t); await new Promise((n) => setTimeout(n, 200)) } return out.slice(1).sort((a, b) => a - b) }, two)
  say(`  changing conversations, ${name}: middle ${took[15].toFixed(0)} ms, slowest three ${took.slice(-3).map((n) => n.toFixed(0)).join(', ')} ms`)
}
const pidsOf = (word) => (win ? spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'node*' -and $_.CommandLine -like '*${word}*' } | ForEach-Object { $_.ProcessId }`], { encoding: 'utf8' }) : spawnSync('pgrep', ['-f', word], { encoding: 'utf8' })).stdout.split(/\s+/).filter(Boolean).map(Number).filter((n) => n !== process.pid && n !== child.pid)

const PHASE = process.env.PHASE
const the = (id) => (n) => page.locator(`[data-plugin="${id}"] [data-cy="${n}"]`).first()
const card = async (id) => (await page.locator(`[data-plugin="${id}"]`).first().innerText({ timeout: 5000 }).catch(() => '(no card)')).replace(/\s+/g, ' ')
const eleven = async (name) => { await tab('Plugins'); await until(async () => (await page.locator('[data-plugin="elevenlabs"]').count()) > 0, 90000); await pause(8000); say(`  ${name}: ${await card('elevenlabs')}`); await shot(`card-${name}`.replace(/ /g, '-')) }
const accept = async (id) => {
  for (const n of ['plugin-review-install', 'plugin-review-update', 'plugin-install', 'plugin-update']) if (await the(id)(n).count()) { await the(id)(n).click(); say('  pressed', id, n); break }
  await until(async () => (await cy('plugin-review-confirm').count()) > 0, 90000); if (await cy('plugin-review-confirm').count()) { say('  what is read before allowing:', (await card(id)).slice(0, 900)); await shot('review'); await cy('plugin-review-confirm').first().click() } else say('  NO REVIEW for', id)
}
const running = async (version) => say(`  Running ${version} after`, await until(async () => { await donePage(); return new RegExp(`Running · ${version.replace(/\./g, '\\.')}(?![.\\d])`).test(await card('elevenlabs')) }, 180000))
const page_ = async (name) => {
  await tab('Plugins'); await the('elevenlabs')('plugin-configure').click({ timeout: 8000 }); await pause(2500); await pageThere()
  say(`  ${name}, ElevenLabs page: key ${await inPluginPage(`document.querySelector('#key-status').innerText`)}; agent voices: ${(await inPluginPage(`[...document.querySelectorAll('tr')].map((e) => e.innerText).join(' / ')`) ?? '').replace(/\s+/g, ' ').slice(0, 300)}`); await shot(`page-${name}`.replace(/ /g, '-')); await donePage()
}
const folder = () => join(process.env.PLUGINS, 'private-plugins')
const putFolder = async (name) => { fs.rmSync(folder(), { recursive: true, force: true }); fs.cpSync(join(HERE, name), folder(), { recursive: true }); await pause(30000); await tab('Providers'); await tab('Plugins'); await pause(10000) }
const dictate = async (name) => {
  await press('new-conversation'); await pause(2000); say(`  ${name}: microphone ${await mic()}`)
  if (/This Mac/.test(await mic())) await choose('elevenlabs')
  const at = heard().length; await cy('prompt-input').first().fill('Before.'); await speak(); await settled(name, 60000)
  for (const l of heard().slice(at)) say('    the service was asked:', l.slice(0, 200))
  if ((await text('recording-kept')) !== '(not there)') await fix('Discard')
  await clear()
}
const NOTE = join(work, 'WhatsApp saved', '0a1b_voice message.ogg')
let asks = 0
const run = async (name, tools, old) => {
  const word = `WALK ${name.toUpperCase()} ${++asks}`, full = (n) => `mcp__plugin-elevenlabs__${n}`
  const steps = [['call', 'ToolSearch', { query: `select:${tools.map(([n]) => full(n)).join(',')}`, max_results: 5 }], ...tools.map(([n, args]) => ['call', full(n), args]), ['say', `END OF ${word}`]]
  fs.writeFileSync(join(side, 'scripts-claude.json'), JSON.stringify([[word, steps]]))
  const from = seen().length, at = heard().length
  if (!old) await press('new-conversation'); await pause(1000)
  const one = old ? { id: old } : await make('claude'); if (!one.id) return say('  no conversation:', one.no); await show(one.id)
  last.talk = one.id
  await write(`Please read ${word}.`)
  say(`  ${name}: the agent finished after`, await until(async () => (await words('[data-cy="transcript"]')).includes(`END OF ${word}`), 90000), `[${await shot(`agent-${name}`.replace(/ /g, '-'))}]`)
  for (const l of seen().slice(from).filter((l) => /WAS GIVEN|answered=1/.test(l))) say('    told:', l.replace(/^.*?(GIVEN \d+ |answered=1 )/, '').slice(0, 300))
  for (const l of heard().slice(at)) say('    the service was asked:', l.slice(0, 250))
}
const transcribe = (name, more = [], old) => run(name, [['transcribe', { file: NOTE }], ...more], old)
const begin = async () => { await startService(); login.claude(1, 28800); await open(); await pause(8000) }
const finish = async () => { await quit(); service.kill(); try { fs.cpSync(join(DATA, 'logs'), join(out, 'logs'), { recursive: true }) } catch {}; try { fs.copyFileSync(join(SERVICE, 'standin.log'), join(out, 'service.log')) } catch {}; say('DONE', PHASE) }
fs.mkdirSync(dirname(NOTE), { recursive: true }); fs.writeFileSync(NOTE, Buffer.concat([Buffer.from('OggS'), Buffer.alloc(3000, 7)]))
await begin()
if (PHASE === 'fresh') {
  await step('P1 no ElevenLabs yet: install from the folder, key, voice, a voice message', async () => {
    await press('new-conversation'); const early = await make('claude'); await show(early.id); await write('Hello before the plugin.'); await pause(15000)
    await putFolder('tonight'); await eleven('before'); await accept('elevenlabs'); await pause(3000); await donePage(); await running('0.1.8-private.4.1'); await eleven('installed')
    await the('elevenlabs')('plugin-configure').click(); await pause(2000); await saveKey(); await donePage()
    fs.rmSync(folder(), { recursive: true }); await run('voice', [['choose_voice', { voice_id: 'v1' }]]); await transcribe('first message', [['speak', { text: 'Heard you.' }]])
    await transcribe('a conversation from before', [], early.id)
  })
} else if (PHASE === 'old') {
  await step('D1 0.2.99: public ElevenLabs, key, voice; then 0.1.7 in use; then tonight’s', async () => {
    await eleven('before'); await accept('elevenlabs'); await pause(3000); await donePage(); await running('0.1.5'); await the('elevenlabs')('plugin-configure').click(); await pause(2000); await saveKey(); await donePage(); await run('voice', [['choose_voice', { voice_id: 'v1' }]])
    await putFolder('dictation'); await eleven('0.1.7 offered'); await accept('elevenlabs'); await running('0.1.7'); fs.rmSync(folder(), { recursive: true })
    await dictate('dictation with 0.1.7'); await run('speak with 0.1.7', [['speak', { text: 'On seven.' }]]); const early = last.talk
    await putFolder('tonight'); await eleven('tonight offered'); await accept('elevenlabs'); await running('0.1.8-private.4.1'); fs.rmSync(folder(), { recursive: true }); await page_('after tonight')
    await dictate('dictation with tonight'); await transcribe('first message', [['speak', { text: 'Heard you.' }]]); await transcribe('a conversation from before', [], early)
  })
} else if (PHASE === 'again') {
  await step('D2 started again, the folder gone', async () => { await eleven('again'); await dictate('dictation after restart'); await transcribe('after restart', [['speak', { text: 'Still here.' }]]) })
} else if (PHASE === 'back') {
  await step('D3 the way back over tonight’s: 0.1.7’s code, numbered above it', async () => { await putFolder('back'); await eleven('way back offered'); await accept('elevenlabs'); await running('0.1.8-private.4.2'); fs.rmSync(folder(), { recursive: true }); await page_('after the way back'); await dictate('dictation after going back'); await run('speak after going back', [['speak', { text: 'Back again.' }]]) })
} else {
  await step('3 the version of 4 January over it', async () => { await putFolder('january'); await eleven('january offered'); await accept('elevenlabs'); await running('0.1.8-private.5'); await page_('after january'); await run('speak after january', [['speak', { text: 'Still here.' }]]) })
}
await finish()
process.exit(0)
