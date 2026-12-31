// A Claude sign-in renewed under running turns, in the built app: two windows, one made-up login.
// usage: node drive.mjs <program> <work folder> <before|after>, on hosted Windows or Linux only.
// The same cases as on the Mac; here Claude Code keeps its sign-in in a file in the user's folder.
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { joinedCases } from '../cases.mjs'

const [app, work, label] = process.argv.slice(2)
const { chromium } = createRequire(join(process.env.TOOLS, 'package.json'))('playwright-core')
const home = join(work, 'home'), side = join(work, 'standin'), out = process.env.OUT
const PROXY = 'http://127.0.0.1:19691', CA = join(side, 'ca.pem')
if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') { console.error('Hosted machines only.'); process.exit(2) }
const windowsHere = process.platform === 'win32'
/** This machine's own surroundings, without anything that could be a key or lead to another provider. */
const plain = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/token|secret|key|password|anthropic|claude|openai|codex|^GITHUB_|^ACTIONS_|^RUNNER_|^INPUT_|^npm_/i.test(name)))
const env = {
  ...plain,
  ...(windowsHere
    ? { USERPROFILE: home, HOME: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'), TEMP: join(home, 'tmp'), TMP: join(home, 'tmp') }
    : { HOME: home, TMPDIR: join(home, 'tmp'), LANG: 'en_US.UTF-8', PATH: `${home}/.local/bin:${process.env.PATH}`, XDG_CONFIG_HOME: join(home, '.config') }),
  HTTPS_PROXY: PROXY, https_proxy: PROXY, HTTP_PROXY: PROXY, NO_PROXY: '127.0.0.1,localhost', NODE_EXTRA_CA_CERTS: CA, SSL_CERT_FILE: CA,
  BROCREW_QA: '1', BROCREW_SKIP_UPDATE_CHECK: '1', DISABLE_AUTOUPDATER: '1',
}
const t0 = Date.now()
const say = (...words) => { const line = `${((Date.now() - t0) / 1000).toFixed(1).padStart(7)} ${words.join(' ')}`; console.log(line); fs.appendFileSync(join(out, 'walk.txt'), line + '\n') }
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end; await pause(150)) if (await Promise.resolve(f()).catch(() => false)) return true; return false }
const steer = (name, value) => fs.writeFileSync(join(side, name), String(value))
const lines = (name) => fs.readFileSync(join(side, name), 'utf8').split('\n').filter(Boolean)
const count = (text) => lines('standin.log').filter((l) => l.includes(` ${text} `) || l.endsWith(` ${text}`)).length

// The made-up login, where Claude Code keeps its own.
const KEPT = join(home, '.claude', '.credentials.json')
const login = (gen, seconds) => {
  const made = JSON.stringify({ claudeAiOauth: { accessToken: `sk-ant-oat01-made-up-walk-${gen}-not-real`, refreshToken: `sk-ant-ort01-made-up-walk-${gen}-not-real`, expiresAt: Date.now() + seconds * 1000, scopes: ['user:inference', 'user:profile', 'user:sessions:claude_code'], subscriptionType: 'max', rateLimitTier: 'default_claude_max_5x' } })
  // Written beside it and put in its place, so that nobody reads half of it.
  fs.writeFileSync(`${KEPT}.next`, made, { mode: 0o600 }); fs.renameSync(`${KEPT}.next`, KEPT)
}
const loginNow = () => { try { return Number(/oat01-made-up-walk-(\d+)-/.exec(fs.readFileSync(KEPT, 'utf8'))?.[1] ?? 0) } catch { return -1 } }

const windows = {}
let shots = 0
async function open(name) {
  const w = (windows[name] ??= { name, port: name === 'A' ? 9447 : 9448, data: join(windowsHere ? env.APPDATA : join(home, '.config'), '@brobot2', name === 'A' ? 'desktop' : 'second') })
  const logFile = fs.openSync(join(out, `app-${name}.log`), 'a')
  w.child = spawn(app, [...(process.env.APP_ARGS ? process.env.APP_ARGS.split('|') : []), `--user-data-dir=${w.data}`, `--remote-debugging-port=${w.port}`, '--use-mock-keychain'], { env, stdio: ['ignore', logFile, logFile] })
  fs.closeSync(logFile)
  w.browser = undefined; w.page = undefined
  await until(async () => (w.browser = await chromium.connectOverCDP(`http://127.0.0.1:${w.port}`)) !== undefined, 60000)
  await until(() => (w.page = w.browser.contexts()[0]?.pages().find((p) => /^(file|app):/.test(p.url()))) !== undefined, 60000)
  await w.page.waitForFunction(() => window.api?.runtime !== undefined, null, { timeout: 60000 })
  await w.page.locator('[data-cy="rail-settings"]').first().waitFor({ timeout: 60000 })
  const receipt = await w.page.evaluate(() => window.api.getAppInfo())
  if (receipt.build?.commit !== process.env.PRODUCT) throw new Error(`Unexpected packaged commit: ${receipt.build?.commit}`)
  say(`BUILD ${receipt.build.commit}`)
  return w
}
async function quit(w) {
  await w.browser.newBrowserCDPSession().then((s) => s.send('Browser.close')).catch(() => {})
  const gone = await until(() => w.child.exitCode !== null || w.child.signalCode !== null, 25000)
  if (!gone) w.child.kill('SIGKILL')
  say(`  window ${w.name} ${gone ? 'quit by itself' : 'had to be ended by its process number'}`)
  await pause(1500)
}
const shot = async (w, name) => { const f = `${String(++shots).padStart(2, '0')}-${name}.png`; await w.page.screenshot({ path: join(out, f) }).catch(() => {}); return f }
const cy = (w, n) => w.page.locator(`[data-cy="${n}"]:visible`)
const show = async (w, id) => {
  const row = w.page.locator(`[data-cy="open-session-${id}"]:visible`).first()
  if (await row.isVisible()) await row.click({ timeout: 10000 })
  else {
    await cy(w, 'rail-sessions').first().click({ timeout: 10000 })
    await w.page.locator(`[data-session-id="${id}"][data-cy^="library-row-"]`).getByRole('button', { name: /^Open / }).first().click({ timeout: 12000 })
  }
  await cy(w, 'transcript').first().waitFor({ timeout: 20000 })
}

const write = async (w, text) => { await cy(w, 'prompt-input').first().fill(text); await cy(w, 'send-prompt').or(cy(w, 'queue-prompt')).first().click({ timeout: 15000 }) }
const said = async (w) => (await cy(w, 'transcript').first().innerText().catch(() => '')).replace(/\s+/g, ' ')
let tags = 0
const newTag = () => `TAG-${100 + ++tags}`
/** A new conversation that has answered once, so that its account has been asked. */
async function conversation(w) {
  const asked = lines('whose.log').length
  const id = await w.page.evaluate(() => window.api.runtime.createSession({ provider: 'claude', connectionId: 'claude:sign-in', model: 'haiku', approvalMode: 'auto' }).then((s) => s.sessionId))
  await show(w, id)
  const tag = newTag()
  await write(w, `Please do ${tag}.`)
  if (!(await until(() => count(`ANSWERED ORDINARY ${tag}`) > 0, 60000))) throw new Error(`no first answer; ${(await said(w)).slice(-300)}`)
  await until(() => lines('whose.log').slice(asked).some((l) => l.includes('SAID')), 20000)
  await pause(1500)
  return id
}
/** A turn whose request waits at the service. */
async function working(w) {
  const tag = newTag()
  steer('hold', `${fs.existsSync(join(side, 'hold')) ? fs.readFileSync(join(side, 'hold'), 'utf8') : ''} ${tag}`)
  await write(w, `Please do ${tag}.`)
  if (!(await until(() => count(`HELD ORDINARY ${tag}`) > 0, 60000))) throw new Error('the turn never reached the service')
  return tag
}
/** The login is replaced by another program, and the service refuses the old one from now on. */
const replacedElsewhere = () => { const was = loginNow(); login(was + 1, 28800); steer('ended', was) }
const release = () => steer('hold', '')
const wentOn = (tag) => count(`ANSWERED CARRY ${tag}`)
/** What the service received for a turn: every request and its kind, refused or cut ones too. */
const received = (tag) => { const all = lines('standin.log').filter((l) => l.includes(' ASKED ') && l.split(' ').includes(tag)).map((l) => /ASKED (\S+)/.exec(l)[1]); return ['ORDINARY', 'CARRY', 'RESTART'].map((k) => `${k.toLowerCase()} ${all.filter((one) => one === k).length}x`).join(', ') }
const asks = (kind, tag) => count(`ASKED ${kind} ${tag}`)
/** The requests that brought a message, alone or with others, whatever the app said beside it. */
const brought = (tag) => lines('standin.log').filter((l) => l.includes(' ASKED ') && (/ new=(\S*)/.exec(l)?.[1] ?? '').split('+').includes(tag)).length
login(1, 28800); steer('ended', 0); release(); steer('whose', 'a'); steer('whose-wait', 0)
// What Claude Code itself says of this made-up login: field names only.
try { const s = JSON.parse(execFileSync(join(home, 'real', windowsHere ? 'claude.exe' : 'claude'), ['--setting-sources=', 'auth', 'status', '--json'], { env, encoding: 'utf8' })); say(`Claude Code itself says of a made-up login: ${Object.keys(s).join(', ')}; an email ${s.email ? 'named' : 'not named'}, an organization ${s.orgId ? 'named' : 'not named'}`) } catch (e) { say('Claude Code itself says nothing', String(e).slice(0, 160)) }

const shared = join(env.APPDATA, '@brobot2')
fs.mkdirSync(shared, { recursive: true })
fs.writeFileSync(join(shared, 'assistant.md'), 'Answer the fictional workspace examples briefly.\n')
let a
try {
  a = await open('A')
  const result = await joinedCases({
    a, cy, say, pause, until, write, shot, show, conversation, newTag, steer,
    count, brought, lines, replacedElsewhere, release, out,
  })
  process.exitCode = result
} finally {
  if (a) await quit(a)
  process.exit(process.exitCode ?? 1)
}
