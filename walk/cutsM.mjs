// Walks the packaged app through made-up login ends and writes down what a person sees.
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
const mac = process.platform === 'darwin'
const DATA = mac ? join(home, 'Library/Application Support/@brobot2/desktop') : join(work, 'data')
for (const one of [home, side, out, join(home, 'AppData/Roaming'), join(home, 'AppData/Local/Temp'), join(home, '.claude'), join(home, '.codex')]) fs.mkdirSync(one, { recursive: true })
const PROXY = 'http://127.0.0.1:19691', PORT = 9447
const env = mac ? {
  HOME: home, CFFIXED_USER_HOME: home, USER: process.env.USER, TMPDIR: join(home, 'tmp'), LANG: 'en_US.UTF-8', PATH: `${home}/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin`,
  HTTPS_PROXY: PROXY, https_proxy: PROXY, HTTP_PROXY: PROXY, NO_PROXY: '127.0.0.1,localhost', NODE_EXTRA_CA_CERTS: join(side, 'ca.pem'), SSL_CERT_FILE: join(side, 'ca.pem'), CODEX_CA_CERTIFICATE: join(side, 'ca.pem'),
  BROCREW_QA: '1', BROCREW_SKIP_UPDATE_CHECK: '1', DISABLE_AUTOUPDATER: '1',
} : win ? {
  ...Object.fromEntries(['SystemRoot', 'windir', 'ComSpec', 'PATHEXT', 'SystemDrive', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'USERNAME', 'OS'].map((k) => [k, process.env[k]]).filter(([, v]) => v !== undefined)),
  PATH: ['C:\\Windows\\System32', 'C:\\Windows', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0', 'C:\\Program Files\\Git\\cmd', 'C:\\Program Files\\Git\\bin'].join(';'),
  USERPROFILE: home, HOME: home, HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2),
  APPDATA: join(home, 'AppData\\Roaming'), LOCALAPPDATA: join(home, 'AppData\\Local'), TEMP: join(home, 'AppData\\Local\\Temp'), TMP: join(home, 'AppData\\Local\\Temp'),
  HTTPS_PROXY: PROXY, https_proxy: PROXY, HTTP_PROXY: PROXY, NO_PROXY: '127.0.0.1,localhost', NODE_EXTRA_CA_CERTS: join(side, 'ca.pem'), SSL_CERT_FILE: join(side, 'ca.pem'), CODEX_CA_CERTIFICATE: join(side, 'ca.pem'),
  BROCREW_QA: '1', BROCREW_SKIP_UPDATE_CHECK: '1', DISABLE_AUTOUPDATER: '1',
} : {
  HOME: home, USER: 'runner', DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY, TMPDIR: join(home, 'tmp'), LANG: 'en_US.UTF-8', PATH: `${home}/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin`,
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
const files = { claude: join(home, '.claude/.credentials.json'), codex: join(DATA, 'provider-homes/default/brobot/codex/auth.json') }
const login = {
  claude(gen, seconds) {
    const made = JSON.stringify({ claudeAiOauth: { accessToken: `sk-ant-oat01-made-up-walk-${gen}-not-real`, refreshToken: `sk-ant-ort01-made-up-walk-${gen}-not-real`, expiresAt: Date.now() + seconds * 1000, scopes: ['user:inference', 'user:profile', 'user:sessions:claude_code', 'user:mcp_servers'], subscriptionType: 'max', rateLimitTier: 'default_claude_max_5x' } })
    if (!mac) return fs.writeFileSync(files.claude, made, { mode: 0o600 })
    try { security('delete-generic-password', ...ITEM, KEYCHAIN) } catch {}
    security('add-generic-password', '-A', ...ITEM, '-w', made, KEYCHAIN)
  },
  codex(gen, seconds) {
    const token = madeJwt(gen, seconds); fs.mkdirSync(dirname(files.codex), { recursive: true })
    fs.writeFileSync(files.codex, JSON.stringify({ auth_mode: 'chatgpt', OPENAI_API_KEY: null, tokens: { id_token: token, access_token: token, refresh_token: `rt-made-up-walk-${gen}-not-real`, account_id: 'made-up-walk-account' }, last_refresh: new Date().toISOString() }))
  },
}
const generation = {
  claude() { try { return Number(/oat01-made-up-walk-(\d+)-/.exec(mac ? security('find-generic-password', ...ITEM, '-w', KEYCHAIN) : fs.readFileSync(files.claude, 'utf8'))?.[1] ?? 0) } catch { return -1 } },
  codex() { try { return JSON.parse(Buffer.from(JSON.parse(fs.readFileSync(files.codex, 'utf8')).tokens.access_token.split('.')[1], 'base64url')).made_up_gen } catch { return -1 } },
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
  child = spawn(mac ? join(app, 'Contents/MacOS/BroCrew') : join(app, 'node_modules/electron/dist/electron'), [...(mac ? ['--use-mock-keychain'] : [app, '--no-sandbox', '--password-store=basic']), `--user-data-dir=${DATA}`, `--remote-debugging-port=${PORT}`], { env, stdio: ['ignore', fs.openSync(join(out, 'app.log'), 'a'), fs.openSync(join(out, 'app.log'), 'a')] })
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
  try { await run() } catch (error) { say('  STEP FAILED', String(error).split('\n')[0].slice(0, 300)); await shot('failed').catch(() => {}) }
}


steer('ended-claude', 0); steer('renewal-claude', 'ok'); steer('slow-claude', 0); login.claude(1, 28800); fs.writeFileSync(join(home, '.claude.json'), '{"hasCompletedOnboarding":true}')
await open(); say(`${label}: ${await page.evaluate(() => document.title)}`)
let tag = 0; const kept = []
const send = (id, text) => page.evaluate(([s, t]) => window.api.runtime.send({ sessionId: s, text: t }).then(() => null, (e) => String(e).slice(0, 200)), [id, text])
/** The login changes hands somewhere on this computer: a good one is there, and the old one is refused. */
const replaced = (next) => { const g = generation.claude(); login.claude(next ?? g + 1, 28800); steer('ended-claude', g) }
async function cut(name, { first = false, works = false, back = false, again = '', earlier = false, as, how }) {
  await step(name, async () => {
    steer('slow-claude', 0); const made = await make('claude'); if (made.no) return say('  refused:', made.no); const id = made.id
    if (!first) { const t = ++tag; await send(id, `${earlier ? `BACK-${t}, RUN-${t} first, then ` : ''}Say hello, END-${t}.`); say('  answered before:', await answered(`END-${t}`, 60000), 's'); await pause(4000) }
    const t = ++tag, from = seen().length; kept.push({ name, id, t }); steer('slow-claude', 7000); const no = await send(id, `${back ? `BACK-${t}, ` : ''}${works ? `RUN-${t} first, then ` : ''}say hello, END-${t}.`); if (no) say('  send refused', no)
    await pause(works ? 5000 : 2500); const g = generation.claude(); how === 'ends' ? dies('claude', 'ok') : replaced(as); if (again === 'every login') steer('ended-claude', g + 50); if (again === 'going on') steer('goon-claude', 1); await pause(6500); steer('slow-claude', 0); await pause(again ? 45000 : 22000)
    await show(id); const now = await look(); say(`  the person sees: ${now.notices.join(' | ').slice(0, 300)}`); say(`  the page ends: ${now.said.slice(-200)} [${await shot(name.split(' ')[0])}]`)
    for (const l of seen().slice(from).filter((l) => /ASKED|REFUSED|RENEWAL/.test(l))) say('  ', l.slice(11, 170))
    const told = seen().slice(from).filter((l) => /ASKED.*(Continue answering the last message|Check what already happened and whether)/.test(l)).length
    const rows = await page.evaluate((s) => (document.querySelector('[data-cy="transcript"]')?.innerText.match(/Continue answering the last message|Your turn was cut off at/g) ?? []).length, id)
    say(`  RESULT ${name}: ${rows} time(s) told to go on, ${told} of them answered by the model, ${seen().slice(from).filter((l) => /REFUSED GO-ON/.test(l)).length} request(s) to go on refused, ${seen().slice(from).filter((l) => /RENEWAL/.test(l)).length} renewal(s)`); if (again) { steer('ended-claude', 0); steer('goon-claude', 0); login.claude(generation.claude() + 5, 28800) }
  })
}
/** Several conversations are cut off at the same moment, and share one renewal. */
async function together(name, count, how) {
  await step(name, async () => {
    steer('slow-claude', 0); const all = []; for (let i = 0; i < count; i++) { const made = await make('claude'); if (made.no) return say('  refused:', made.no); const t = ++tag; await send(made.id, `Say hello, END-${t}.`); await answered(`END-${t}`, 60000); all.push(made.id) }
    await pause(4000); const from = seen().length; steer('slow-claude', 7000); await Promise.all(all.map((id) => send(id, `Say hello, END-${++tag}.`))); await pause(2500); how === 'ends' ? dies('claude', 'ok') : replaced(); await pause(6500); steer('slow-claude', 0); await pause(30000)
    let on = 0; for (const id of all) { await show(id); let now = await look(); const first = /carrying on/.test(now.notices.join(' ')); if (!first) { await pause(4000); now = await look() } if (/carrying on/.test(now.notices.join(' '))) on++
      const file = join(DATA, fs.readdirSync(DATA).find((f) => /\.sqlite$|^app\.db$/.test(f))); const told = JSON.parse(execFileSync('sqlite3', ['-readonly', '-json', '-cmd', '.timeout 5000', file, `select ordinal, substr(json_extract(payload, '$.text'), 1, 60) as text from events where session_id = '${id}' and type = 'user_turn' and json_extract(payload, '$.appNotice') = 'a-turn-continued-after-sign-in'`], { encoding: 'utf8' }) || '[]')
      say(`   #${all.indexOf(id) + 1}: told ${told.length} time(s) by the record; shows the line ${first ? 'at once' : /carrying on/.test(now.notices.join(' ')) ? 'after 4 more seconds' : 'NOT'}: ${now.notices.join(' | ').slice(0, 260)}`); if (told.length !== 1 && how === 'ends' || !/carrying on/.test(now.notices.join(' '))) await shot(`${name.split(' ')[0]}-${all.indexOf(id) + 1}`)
      kept.push({ name: `${name} #${all.indexOf(id) + 1}`, id, t: 0 }) }
    say(`  RESULT ${name}: ${on} of ${count} go on; ${seen().slice(from).filter((l) => /ASKED.*(Continue answering the last message|Check what already happened and whether)/.test(l)).length} continuations answered, ${seen().slice(from).filter((l) => /RENEWAL/.test(l)).length} renewal(s) asked`)
  })
}
/** Everything is paused while the login is renewed, or before it ends; Resume a while later. */
async function pausedWhile(name, when) {
  await step(name, async () => {
    steer('slow-claude', 0); const made = await make('claude'); if (made.no) return say('  refused:', made.no); const id = made.id
    const a = ++tag; await send(id, `Say hello, END-${a}.`); await answered(`END-${a}`, 60000); await pause(4000)
    const t = ++tag, from = seen().length, new_ = (re) => seen().slice(from).filter((l) => re.test(l)).length
    const press = (act) => page.evaluate((what) => window.api.runtime.pause(what), act)
    steer('slow-claude', 7000); await send(id, `Say hello, END-${t}.`); await pause(2500)
    if (when === 'before') say('  paused:', await press('pause')); dies('claude', 'ok')
    if (when === 'during') { for (let i = 0; i < 300 && !new_(/RENEWAL/); i++) await pause(50); say('  renewals asked when Pause is pressed:', new_(/RENEWAL/), 'told so far:', new_(/ASKED.*(Continue answering|Check what already happened)/)); say('  paused:', await press('pause')) }
    await pause(4000); steer('slow-claude', 0); await pause(30000); await show(id); const held = new_(/ASKED.*(Continue answering the last message|Check what already happened and whether)/)
    say(`  while paused: ${held} continuation(s); the person sees: ${(await look()).notices.join(' | ').slice(0, 300)} [${await shot(name.split(' ')[0])}]`)
    say('  paused after Resume:', await press('resume')); await pause(20000); const after = new_(/ASKED.*(Continue answering the last message|Check what already happened and whether)/)
    say(`  the person sees: ${(await look()).notices.join(' | ').slice(0, 300)} [${await shot(name.split(' ')[0] + '-resumed')}]`)
    kept.push({ name, id, t }); say(`  RESULT ${name}: ${held} continuation(s) while paused, ${after} after Resume, ${new_(/RENEWAL/)} renewal(s)`)
  })
}
await pausedWhile('P1 paused during the renewal', 'during')
await pausedWhile('P2 paused before the login ends', 'before')
await together('K1 five conversations at once, the login ends', 5, 'ends')
await cut('E1 just begun, with background work of an earlier turn', { earlier: true, how: 'ends' })
await cut('M1 after a command, the login ends', { works: true, how: 'ends' })
await cut('N2 the first message of a new conversation, replaced elsewhere', { first: true, how: 'replaced' })
await cut('R3 just begun, going on is refused as well', { how: 'ends', again: 'going on' })
steer('ended-claude', 0); login.claude(60, 28800)
await cut('A1 just begun, replaced by ANOTHER account', { how: 'replaced', as: 100 })
await quit()
// What the record holds from that message on.
const db = fs.readdirSync(DATA).find((f) => /\.sqlite$|^app\.db$/.test(f)); say('record:', db)
for (const { name, id } of kept) {
  const rows = JSON.parse(execFileSync('sqlite3', ['-readonly', '-json', join(DATA, db), `select ordinal, type, payload from events where session_id = '${id}' and ordinal >= (select max(ordinal) from events where session_id = '${id}' and type = 'user_turn' and payload like '%END-%') order by ordinal`], { encoding: 'utf8', maxBuffer: 1e8 }) || '[]')
  say(`ROWS ${name}`); for (const r of rows) { const p = JSON.parse(r.payload); say(`   ${r.ordinal} ${r.type} ${JSON.stringify(Object.fromEntries(Object.entries(p).filter(([k]) => ['state', 'cause', 'fatal', 'message', 'category', 'label', 'name', 'text', 'loginRefused', 'because', 'phase', 'running', 'status', 'notes', 'source', 'kind', 'attribution', 'appNotice', 'provider'].includes(k)))).slice(0, 230)}`) }
}
fs.copyFileSync(join(side, 'standin.log'), join(out, 'standin.log')); const logs = join(DATA, 'logs'); if (fs.existsSync(logs)) fs.cpSync(logs, join(out, 'logs'), { recursive: true })
say('DONE'); process.exit(0)
