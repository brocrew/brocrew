import { createRequire } from 'node:module'
import { appendFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const { GITHUB_WORKSPACE: repo, WALK_ROOT: root, WALK_PROOF: proof, WALK_PREFIX: prefix } = process.env
const require = createRequire(join(repo, 'apps/desktop/package.json'))
const { _electron } = require('playwright')
const servers = ['a', 'b', 'c']
const row = '[data-cy="connection-row"]'
const assistant = '[data-cy="assistant-message"]'
let app
// The build that is started: for an upgrade first the older one, then this one on the same data.
let build = process.env.WALK_OLD ?? repo
let ui
let whose // the folder of the BroCrew that is meant, when a second one runs
let provider
let results
let challenged
const shotsMade = new Set()
const expected = new Map()

const now = () => Date.now()
const words = (value) => value?.replace(/\s+/g, ' ').trim() ?? ''
const pathTo = (name) => join(proof, provider, name)
const cleanText = (text) => String(text).replace(/(?:sk|ghp)-[\w-]{8,}/g, '[fictional key removed]')
const write = (name, value) => writeFileSync(pathTo(name), JSON.stringify(value, null, 2))
const byId = (name) => `[data-cy="${name}"]`
const windowOf = () => ui.page
const visible = (name) => windowOf().locator(byId(name)).and(windowOf().locator(':visible'))
const button = async (name, timeout = 12000) => visible(name).first().click({ timeout })
const serverName = (where) => `${prefix}-${where[0]}` // a server can be added more than once, as a1, a2 …
const serverLabel = (where) => `Shelf ${where.toUpperCase()}`

function docker(...args) {
  const [command, ...first] = JSON.parse(process.env.WALK_DOCKER ?? '["docker"]')
  return execFileSync(command, [...first, ...args], { encoding: 'utf8', timeout: 20000, maxBuffer: 8 * 1024 * 1024 })
}

function receipts() {
  const output = []
  for (const where of servers) {
    if (where === challenged) {
      output.push(...(results.lastReceipts?.filter((one) => one.server === where) ?? []))
      continue
    }
    const log = docker('exec', serverName(where), 'cat', '/var/log/walk-model.log')
    output.push(...log.split('\n').flatMap((line) => {
      const match = /WALK_RECEIPT (\{.*\})$/.exec(line)
      if (!match) return []
      const event = JSON.parse(match[1])
      return event.provider === provider ? [{ ...event, response: cleanText(event.response) }] : []
    }))
  }
  results.lastReceipts = output
  return output
}

async function shot(name) {
  try {
    await windowOf().screenshot({ path: pathTo(name + '.png'), timeout: 15000 })
    shotsMade.add(name)
  } catch (error) {
    console.log('NO PICTURE', name, String(error.message).slice(0, 120))
  }
}

async function until(description, check, seconds = 55) {
  const started = now()
  while (now() - started < seconds * 1000) {
    const value = await check()
    if (value) return { value, ms: now() - started }
    await ui.wait(350)
  }
  throw new Error(description + ` was not observed within ${seconds}s`)
}

async function macApp() {
  const { chromium } = require('playwright'), script = join(process.env.WALK_KIT, 'mac', 'app.sh')
  const port = execFileSync(script, ['start', provider], { encoding: 'utf8', timeout: 90000 }).trim().split('\n').at(-1)
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
  const windows = () => browser.contexts().flatMap((context) => context.pages())
  return {
    windows,
    firstWindow: async () => { for (let n = 0; n < 90; n++) { if (windows().length) return windows()[0]; await new Promise((done) => setTimeout(done, 500)) } throw new Error('no window on the Mac') },
    // A real quit by its own process number; the script waits until it is gone.
    close: async () => { await browser.close().catch(() => {}); execFileSync(script, ['stop', provider], { encoding: 'utf8', timeout: 90000 }) },
  }
}

async function launch() {
  const home = join(root, whose ?? provider, 'home')
  mkdirSync(join(home, '.ssh'), { recursive: true, mode: 0o700 })
  cpSync(join(root, 'ssh', 'config'), join(home, '.ssh', 'config'))
  app = process.platform === 'darwin' ? await macApp() : await _electron.launch({
    executablePath: createRequire(join(build, 'apps/desktop/package.json'))('electron'),
    args: [
      join(build, 'apps/desktop'),
      `--user-data-dir=${join(root, whose ?? provider, 'data')}`,
      ...(process.platform === 'win32' ? [] : ['--no-sandbox']),
      '--use-mock-keychain',
    ],
    env: process.platform === 'win32' ? {
      // The whole environment: a short list makes PowerShell's module commands about 20 s slower each.
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^path$|TOKEN|SECRET|^ACTIONS_|^GITHUB_/i.test(name))),
      PATH: 'C:\\Windows\\System32\\OpenSSH;C:\\Windows\\System32;C:\\Windows;C:\\Windows\\System32\\Wbem;C:\\Windows\\System32\\WindowsPowerShell\\v1.0',
      BROCREW_SKIP_UPDATE_CHECK: '1',
    } : {
      HOME: home,
      USER: 'runner',
      PATH: process.env.PATH,
      DISPLAY: process.env.DISPLAY,
      XAUTHORITY: process.env.XAUTHORITY,
      LANG: 'C.UTF-8',
      TMPDIR: join(root, whose ?? provider),
      XDG_CONFIG_HOME: join(home, '.config'),
      BROCREW_SKIP_UPDATE_CHECK: '1',
    },
  })
  for (const stream of [app.process?.()?.stdout, app.process?.()?.stderr]) stream?.on('data', (chunk) => { try { appendFileSync(join(proof, provider, 'app-said.log'), String(chunk).replace(/[A-Za-z0-9+/=]{120,}/g, '…')) } catch {} })
  await app.firstWindow({ timeout: 45000 })
  const { value: window } = await until('built main window', async () => {
    for (const candidate of app.windows()) {
      if (candidate.isClosed()) continue
      if (await candidate.evaluate(() => window.api?.runtime !== undefined && document.querySelector('[data-cy=new-conversation]') !== null).catch(() => false))
        return candidate
    }
    return false
  }, 50)
  ui.pointAt(window)
  await ui.wait(1500)
  // On the small screen of a hosted Windows machine the wide list would push the agent panel over the Send button.
  if (process.platform !== 'win32' && !(await window.locator(byId('rail-conversations')).isVisible().catch(() => false))) await ui.press(byId('rail-fold'))
  await ui.wait(800)
  await shot('00-opened')
  const info = await window.evaluate(() => window.api.getAppInfo())
  results.builtApp = { commit: info.build.commit, version: info.version }
}

async function checkpoint() {
  const serverRows = await windowOf().evaluate(async () => (
    (await window.api.runtime.providerConnections()).map(({ id, name, provider }) => ({ id, name, provider }))
  ))
  return serverRows.filter((item) => item.provider === provider && /^Shelf [ABC]\d*$/.test(item.name))
}

async function showServer(where) { // from Settings
  await ui.providers(provider)
  await windowOf().locator(row).and(windowOf().locator(':visible'))
    .filter({ hasText: serverLabel(where) }).first().click({ timeout: 12000 })
}

async function configure(where, untouched = false) {
  await ui.providers(provider)
  const scope = ui.card(provider)
  // With no connection yet the choices stand there at once; later an Add button opens them.
  const choice = windowOf().locator(scope + byId(`connection-add-${provider}-server`)).first()
  await until('a way to add a server', async () => {
    if (await choice.isVisible().catch(() => false)) return true
    const add = windowOf().locator(scope + byId('connection-add')).first()
    if (await add.isVisible().catch(() => false)) await add.click({ timeout: 4000 }).catch(() => {})
    else await ui.providers(provider)
    return false
  }, 40)
  await choice.click({ timeout: 10000 })
  await visible('connection-new-name').fill(serverLabel(where), { timeout: 10000 })
  await visible('connection-field-host').fill(`shelf-${where}`, { timeout: 10000 })
  await button('connection-key-save')
  await until(`Settings row for ${where}`, async () => (await checkpoint()).some((one) => one.name === serverLabel(where)))
  await showServer(where)
  if (untouched) return
  let signed = false
  let nextCheck = 0
  const ready = await until(`Ready row for ${where}`, async () => {
    const matching = windowOf().locator(row).and(windowOf().locator(':visible'))
      .filter({ hasText: serverLabel(where) }).first()
    const label = words(await matching.textContent({ timeout: 6000 }))
    if (/Ready/.test(label)) return label
    if (now() < nextCheck) return false
    const detail = windowOf().locator(scope + byId('server-line')).first()
    const status = words(await detail.textContent({ timeout: 1500 }).catch(() => ''))
    if (/setting up|checking/i.test(label + status)) return false
    const command = windowOf().locator(scope + byId('server-command')).first()
    const prompt = words(await command.textContent({ timeout: 1500 }).catch(() => ''))
    if (process.env.WALK_SIGN_IN === 'account' && !signed && /sign in|login|not signed|refused/i.test(status + prompt)) {
      results.setup.push({ where, status, prompt, signIn: docker('exec', serverName(where), 'bash', '/opt/walk/sign-in-made-up.sh', provider, '1').trim() }); signed = true
    } else if (provider === 'codex' && !signed && /sign in|login|not signed/i.test(status + prompt)) {
      const said = docker('exec', '--user', 'walk', serverName(where),
        'env', 'HOME=/home/walk', 'bash', '/opt/walk/sign-in-codex.sh')
      signed = true
      results.setup.push({ where, signIn: cleanText(said.trim()) })
    }
    await ui.pressWords('Check again', scope)
    nextCheck = now() + 4500
    return false
  }, 900)
  results.setup.push({ where, ready })
}

// What an agent did on its server while BroCrew was away, handed over on a line that breaks. A test aid, not product code.
import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
const N = Number(process.env.WALK_STEPS ?? 36), KB = Number(process.env.WALK_KB ?? 12)
let HEAD = 4200 // what a connection carries before the answer
const whereOf = {}
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const relay = async (path, body) => (await fetch(`http://127.0.0.1:2300${path}`, { method: 'POST', body: JSON.stringify(body ?? {}) })).json()
const line = async (where) => (await relay('/state'))[where]
const set = (where, what) => relay('/set', { where, ...what })
const inside = (where, command) => { try { return docker('exec', serverName(where), 'bash', '-c', command).trim() } catch (error) { return 'FAILED ' + String(error.message).slice(0, 160) } }
const finalFor = (tag) => `Walk completed ${tag}.`
const scripted = (tag, steps) => `Walk ${tag} DO64(${Buffer.from(steps).toString('base64')})`
const pad = (n) => String(n).padStart(4, '0')
const some = (from, to, kb = KB) => Array.from({ length: to - from + 1 }, (_, i) => `run echo out-${pad(from + i)}; head -c ${Math.round(kb * 768)} /dev/urandom | base64 -w0; echo; echo end-${pad(from + i)}`)
const held = (tag, gate) => `run touch /tmp/w${gate}-${tag}; until [ -f /tmp/go${gate}-${tag} ]; do sleep 0.3; done; echo gate`
const go = (where, tag, gate = 1) => inside(where, `touch /tmp/go${gate}-${tag}`)
const stages = (tag, where) => receipts().filter((one) => one.marker === tag && one.server === where).map((one) => one.stage)
async function patiently(what, test, seconds) { const from = now(); while (now() - from < seconds * 1000) { const got = await test(); if (got) return got; await wait(400) } throw new Error(`${what}: not within ${seconds} s`) }

// BroCrew's own record of this walk's conversations, in the walk's own data folder.
const database = () => { for (const at of ['', 'state', 'database']) { const file = join(root, whose ?? provider, 'data', at, 'brobot2.sqlite'); if (existsSync(file)) return file } throw new Error('no database at ' + execFileSync('find', [join(root, whose ?? provider, 'data'), '-name', '*.sqlite'], { encoding: 'utf8' })) }
function rows(name) {
  const db = new DatabaseSync(database(), { readOnly: true })
  try { return db.prepare('select ordinal, type, payload, created_at as at from events where session_id = ? order by generation, ordinal').all(ui.conv[name]) } finally { db.close() }
}
/** What of one message is in the record: each step's command and result, the answer, the endings. */
function recorded(name, tag, steps = N) {
  const all = rows(name), from = all.findLastIndex((one) => one.type === 'user_turn' && one.payload.includes(`Walk ${tag} `)), next = all.findIndex((one, i) => i > from && one.type === 'user_turn' && /Walk [a-z0-9-]+ DO64/.test(one.payload)), mine = all.slice(from + 1, next === -1 ? undefined : next)
  const marks = (type, mark) => mine.filter((one) => one.type === type).flatMap((one) => { const found = [...new Set([...one.payload.matchAll(new RegExp(`${mark}-(\\d{4})`, 'g'))].map((m) => Number(m[1])))]; return found.length === 1 ? found : [] })
  const count = (list) => { const by = {}; for (const n of list) by[n] = (by[n] ?? 0) + 1; return by }
  const look = (list, usual) => { const by = count(list), missing = [], doubled = []; for (let n = 1; n <= steps; n++) { if (!by[n]) missing.push(n); else if (by[n] > usual) doubled.push(`${n}x${by[n]}`) } return { missing: spans(missing), doubled: doubled.slice(0, 12), inOrder: list.every((n, i) => i === 0 || n >= list[i - 1]) } }
  return { userTurn: from >= 0, commands: look(marks('tool_call', 'out'), usual.call), results: look(marks('tool_result', 'out'), usual.result), ends: look(marks('tool_result', 'end'), usual.end),
    answers: mine.filter((one) => one.type === 'assistant_message' && one.payload.includes(finalFor(tag))).length, endings: mine.filter((one) => one.type === 'turn').map((one) => { const p = JSON.parse(one.payload); return p.state ?? p.type }),
    asked: stages(tag, whereOf[name]).filter((one) => one === 'started').length, types: count(mine.map((one) => one.type)) }
}
let usual = { call: 1, result: 1, end: 1, answers: 1 }
const spans = (list) => { const out = []; for (const n of list) { const last = out.at(-1); if (last && last[1] === n - 1) last[1] = n; else out.push([n, n]) } return out.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ') }
const whole = (r) => !r.commands.missing && !r.results.missing && !r.ends.missing && !r.commands.doubled.length && !r.results.doubled.length && r.commands.inOrder && r.results.inOrder && r.answers === usual.answers && r.endings.length === 1

async function open(name) { await button(`open-session-${ui.conv[name]}`, 16000); await windowOf().locator(byId('transcript')).waitFor({ timeout: 10000 }) }
async function send(name, text) {
  await open(name); const from = now()
  while (now() - from < 60000) { await visible('prompt-input').first().fill(text).catch(() => {}); await ui.wait(300); for (const cy of ['send-prompt', 'queue-prompt']) if ((await ui.press(`[data-cy=composer-band] ${byId(cy)}`)) === 'ok') { await ui.wait(500); return cy } await ui.wait(700) }
  throw new Error(`${name} took no message`)
}
async function begin(name, where, mode = 'auto') {
  const tag = `${provider}-warm-${name}`
  await ui.begin(name, provider, serverLabel(where), scripted(tag, `say ${finalFor(tag)}`), { folder: '/home/walk/shelf', answered: 0, picture: false, mode })
  if (!ui.conv[name]) throw new Error(`${name} has no row`)
  whereOf[name] = where; await patiently(`warm ${name}`, () => stages(tag, where).includes('answer') && rows(name).some((one) => one.type === 'turn'), 90)
}
const answersOf = (name, tag) => rows(name).filter((one) => one.type === 'assistant_message' && one.payload.includes(finalFor(tag))).map((one) => `${one.ordinal} ${one.payload.slice(0, 200)}`)
const status = (name) => { const db = new DatabaseSync(database(), { readOnly: true }); try { return db.prepare('select * from provider_session where id = ?').get(ui.conv[name])?.status } finally { db.close() } }
const said = async (name) => { await open(name); await ui.wait(1200); return { header: (await ui.header()).slice(-140), end: (await windowOf().locator(byId('transcript')).innerText()).replace(/DO64\([^)]*\)/g, 'DO64(…)').replace(/[A-Za-z0-9+/=]{80,}/g, '…').replace(/\s+/g, ' ').slice(-420) } }
const appLog = () => { try { return readFileSync(join(root, whose ?? provider, 'data', 'logs', 'brocrew.log'), 'utf8').split('\n').filter((one) => /warn|error/i.test(one)).map((one) => one.slice(0, 220)).slice(-40) } catch (error) { return [String(error).slice(0, 80)] } }

let size = 600000 // of one whole hand-over, measured first
let round = 0
/** Each place's agent works while BroCrew is away from it. Then `meet` says how they meet again. */
async function worked(places, { steps, after = '', silently = false } = {}) {
  round += 1; const tags = {}
  for (const name of places) {
    const tag = (tags[name] = `${provider}-r${round}-${name}`)
    await send(name, scripted(tag, [held(tag, 1), ...(steps ?? some(1, N)), ...(after ? [after(tag)].flat() : []), `say ${finalFor(tag)}`].join(' ;; ')))
  }
  for (const name of places) await patiently(`${name} at its gate`, () => inside(whereOf[name], `ls /tmp/w1-${tags[name]}`).startsWith('/tmp'), 60)
  await wait(1500)
  for (const where of new Set(places.map((name) => whereOf[name]))) await set(where, { up: false, cut: null, drop: silently ? 'silent' : 'noticed' })
  await wait(1000)
  for (const name of places) go(whereOf[name], tags[name])
  return tags
}
const done = (name, tag) => patiently(`${name} done on its server`, () => stages(tag, whereOf[name]).includes('answer'), 240)
/** One whole answer waits for each place; the line breaks at each of `cuts` in turn, then stays good. */
async function breaks(name, cuts, rate = 0, tag) {
  const where = whereOf[name], out = { cuts: [] }
  for (const { at, mode, then = 0 } of cuts) {
    const before = (await line(where)).cuts.length
    await set(where, { up: true, rate, delay: rate ? 20 : 0, cut: { at: Math.round(HEAD + at * size), mode } })
    try { const from = now(), left = async () => (await line(where)).cuts.length > before; let nothing = false; await patiently(`cut at ${at}`, async () => (await left()) || (tag && now() - from > 8000 && recorded(name, tag).endings.length > 0 && (await wait(6000), nothing = !(await left()), true)), 130); if (nothing) { out.cuts.push(`${mode} at ${Math.round(at * 100)} %: nothing left to cut`); await set(where, { cut: null }); break } if (mode === 'mute') { await wait(4000); await set(where, { drop: 'noticed', up: false, cut: null }) } const cut = (await line(where)).cuts.at(mode === 'mute' ? -2 : -1); out.cuts.push(`${mode} at ${Math.round(at * 100)} % (${cut.bytes} bytes)`) } catch (error) { out.cuts.push(`NOT CUT ${at} ${mode}: ${error.message}`) }
    await wait(then)
  }
  await set(where, { up: true, cut: null }); return out
}
async function meet(name, tag, cuts, rate = 0) {
  const out = await breaks(name, cuts, rate, tag)
  const from = now(); try { await patiently('the end in the record', () => { const r = recorded(name, tag); return r.answers > 0 && r.endings.length > 0 }, 150); out.endAfter = ((now() - from) / 1000).toFixed(0) } catch (error) { out.end = error.message }
  await wait(5000); return out
}
async function trial(label, plan, options = {}) {
  await runCase(label, async () => {
    const places = Object.keys(plan), tags = await worked(places, options); await Promise.all(places.map((name) => done(name, tags[name]))); await wait(1500)
    const out = {}; const met = await Promise.all(places.map((name) => meet(name, tags[name], plan[name], options.rate)))
    places.forEach((name, i) => { const r = recorded(name, tags[name]); out[name] = { ...met[i], whole: whole(r), ...r } })
    if (options.look !== false) for (const name of places) { out[name].window = await said(name); await shot(`${label}-${name}`) }
    return out
  })
}
async function runCase(label, run) {
  const from = now()
  try { results.cases[label] = await run() } catch (error) { results.cases[label] = { error: cleanText(error.stack).slice(0, 700) }; if (ui.page && !ui.page.isClosed()) await shot(label + '-issue') }
  results.took[label] = Math.round((now() - from) / 1000); console.log(label, results.took[label], 's', JSON.stringify(results.cases[label]).slice(0, 3000)); write('results.json', results)
}
/** The first round, on a good line: how large the answer is and what a whole record looks like here. */
async function measure() {
  await runCase('whole', async () => {
    const tags = await worked(['a', 'b', 'c']); await Promise.all(['a', 'b', 'c'].map((name) => done(name, tags[name]))); await wait(1500)
    const met = await Promise.all(['a', 'b', 'c'].map((name) => meet(name, tags[name], [])))
    const out = { met }, all = rows('a'), at = (type, mark) => all.filter((one) => one.type === type && one.payload.includes(`${mark}-0002`)).length
    usual = { call: at('tool_call', 'out'), result: at('tool_result', 'out'), end: at('tool_result', 'end'), answers: answersOf('a', `${provider}-warm-a`).length }; out.answersLive = answersOf('a', `${provider}-warm-a`); out.answersHandedOver = answersOf('a', tags.a); out.usual = usual
    const last = (await line('a')).conns.at(-1); size = Math.max(...last.bursts.map((one) => one.bytes)); if (last.down - size > 1000) HEAD = last.down - size; else size -= HEAD; Object.assign(out, { size, HEAD }); out.conns = (await line('a')).conns.slice(-4)
    for (const name of ['a', 'b', 'c']) { const r = recorded(name, tags[name]); out[name] = { whole: whole(r), ...r } }
    out.a.window = await said('a'); await shot('whole-a'); return out
  })
}

provider = process.argv[2]
mkdirSync(join(proof, provider), { recursive: true }); process.env.REPO = repo; process.env.SHOTS = join(proof, provider); process.env.SRV = '["true"]'
ui = await import('./ui.mjs')
results = { provider, setup: [], cases: {}, took: {} }
const parts = (process.env.WALK_PART ?? 'cuts').split(/[ -]/)
const cut = (at, mode = 'noticed') => ({ at, mode }), three = (a, b, c) => ({ a: [a].flat(), b: [b].flat(), c: [c].flat() })
/** Ends BroCrew: as a person quits it, or killed as by a crash. */
async function end(how) { const child = app.process(); if (how === 'kill') { const over = new Promise((done) => child.once('exit', done)); child.kill('SIGKILL'); await over } else await app.close(); app = undefined }
/** BroCrew ends while the answers are on their way: once `at` of a's has arrived, and `later` ms after that. */
async function ended(label, how, at, rate, later = 0) {
  await runCase(label, async () => {
    const places = ['a', 'b', 'c'], tags = await worked(places); await Promise.all(places.map((name) => done(name, tags[name]))); await wait(1500)
    for (const where of places) await set(where, { up: true, rate, delay: rate ? 20 : 0, cut: null })
    const known = new Set((await line('a')).conns.map((one) => one.id))
    const down = async () => Math.max(0, ...(await line('a')).conns.filter((one) => !known.has(one.id)).map((one) => one.down))
    const from = now(); let came = 0; while ((came = await down()) < HEAD + at * size && now() - from < 130000) await wait(2)
    await wait(later); await end(how); const out = { arrived: came, of: size, places: {} }
    for (const where of places) await set(where, { rate: 0, delay: 0 })
    await wait(2000); out.before = Object.fromEntries(places.map((name) => { const r = recorded(name, tags[name]); return [name, { whole: whole(r), missing: r.results.missing, endings: r.endings }] }))
    await launch(); await wait(3000)
    for (const name of places) { await patiently('the end', () => recorded(name, tags[name]).endings.length > 0, 100).catch(() => {}) }
    await wait(6000); for (const name of places) { const r = recorded(name, tags[name]); out[name] = { whole: whole(r), ...r, window: await said(name) } }
    await shot(label); return out
  })
}

const fillFile = () => join(root, provider, 'data', 'fill')
const fillUp = () => { try { execFileSync('dd', ['if=/dev/zero', `of=${fillFile()}`, 'bs=16k'], { stdio: 'ignore' }) } catch {} if (!execFileSync('df', ['--output=target', fillFile()], { encoding: 'utf8' }).includes(join(provider, 'data'))) throw new Error('BroCrew has no disk of its own here'); return execFileSync('df', ['-k', '--output=avail', fillFile()], { encoding: 'utf8' }).trim().split('\n').at(-1).trim() + ' KB free' }
const room = () => execFileSync('rm', ['-f', fillFile()])
const brief = (names, tags, steps) => Object.fromEntries(names.map((name) => { try { const r = recorded(name, tags[name], steps); return [name, { whole: whole(r), missing: r.results.missing, doubled: r.results.doubled, endings: r.endings }] } catch (error) { return [name, String(error.message).slice(0, 120)] } }))
/** What the window says of each conversation, how long it takes to turn to it, and whether its box takes words. */
async function usable(names) {
  const out = {}
  for (const name of names) {
    const from = now(); try {
      await open(name); const openMs = now() - from; const box = windowOf().locator(byId('prompt-input')).first(); await box.fill('Try me', { timeout: 5000 }); const took = (await box.inputValue()) === 'Try me'; await box.fill(''); await ui.wait(400)
      out[name] = { openMs, boxTakesWords: took, header: (await ui.header()).slice(-60), atTheBox: (await windowOf().locator(byId('composer-band')).first().innerText()).replace(/\s+/g, ' ').slice(0, 200), warnings: (await windowOf().evaluate(() => [...document.querySelectorAll('[data-cy=session-error],[data-cy=notice-error],[data-cy=toast],[role=alert]')].filter((e) => e.offsetParent).map((e) => e.innerText.replace(/\s+/g, ' ').slice(0, 180)))).slice(-4) }
    } catch (error) { out[name] = { failed: cleanText(error.message).slice(0, 160), afterMs: now() - from } }
  }
  return out
}
/** Room again: how long until each is whole, with BroCrew left open. */
async function caughtUp(names, tags, steps, seconds = 120) { const from = now(), at = {}; while (now() - from < seconds * 1000 && Object.keys(at).length < names.length) { for (const name of names) if (!(name in at) && brief([name], tags, steps)[name].whole) at[name] = Math.round((now() - from) / 1000); await wait(1000) } return at }

try {
  await launch()
  for (const where of ['a', 'b', 'c']) await configure(where)
  for (const where of ['a', 'b', 'c']) await begin(where, where)
  if (!parts.includes('handing') && !parts.includes('fromagent') && !parts.includes('away') && !parts.includes('known')) await measure()
  if (parts.includes('cuts')) {
    await trial('cut-1-25-50', three(cut(0.01), cut(0.25), cut(0.5)))
    await trial('cut-75-99-silent50', three(cut(0.75), cut(0.99), cut(0.5, 'silent')))
    await trial('word-back-lost-and-silent99', three(cut(0.5, 'mute'), cut(0.99, 'mute'), cut(0.99, 'silent')))
    await trial('five-cuts', three([0.1, 0.3, 0.5, 0.7, 0.9].map((at) => cut(at)), [0.9, 0.7, 0.5, 0.3, 0.1].map((at) => cut(at)), [cut(0.5, 'mute'), cut(0.5), cut(0.98, 'mute'), cut(0.2), cut(0.6, 'mute')]))
  }
  if (parts.includes('fromagent') || parts.includes('away')) {
    // Another agent's message waits behind a turn on a server. BroCrew ends hard once the agent there has it and before BroCrew has heard so.
    const mine = (name, tag, type) => rows(name).filter((one) => one.type === type && one.payload.includes(`Walk ${tag} `))
    const counted = (tag) => scripted(tag, `run echo once >> /tmp/count-${tag} ;; wait 6 ;; say ${finalFor(tag)}`)
    const heldBehind = async (name, n) => {
      const first = `${provider}-first${n}-${name}`, tag = `${provider}-sent${n}-${name}`, by = `${provider}-writes${n}-${name}`
      await send(name, scripted(first, [held(first, 1), `say ${finalFor(first)}`].join(' ;; '))); await patiently('gate', () => inside(whereOf[name], `ls /tmp/w1-${first}`).startsWith('/tmp'), 60)
      await send('b', scripted(by, `call message_agent ${JSON.stringify({ agent: ui.conv[name], text: counted(tag) })} ;; say ${finalFor(by)}`))
      await patiently('it waits', () => mine(name, tag, 'message_queued').length > 0, 60); await patiently('the writer is done', () => stages(by, 'b').includes('answer'), 60); await wait(1500); return { first, tag }
    }
    const times = (name, tag) => ({ asked: receipts().filter((one) => one.marker === tag && one.server === whereOf[name] && one.stage === 'started').map((one) => one.at), done: Number(inside(whereOf[name], `cat /tmp/count-${tag} 2>/dev/null | wc -l`)) })
    const what = (name, tag) => ({ turns: mine(name, tag, 'user_turn').length, held: mine(name, tag, 'message_queued').map((one) => JSON.parse(one.payload).sendInProgress ?? 'no mark'), endings: mine(name, tag, 'message_unqueued').map((one) => JSON.parse(one.payload).reason), ...times(name, tag) })
    // It waits behind a turn that ends on the server while BroCrew is closed, or that still runs as it opens.
    for (const [n, how] of [[20, 'quit'], [21, 'kill']]) if (parts.includes('away')) await runCase(`${how}-and-the-turn-ends-meanwhile`, async () => {
      const a = await heldBehind('a', n), c = await heldBehind('c', n), out = {}
      await end(how); go('a', a.first); await wait(12000); out.whileClosed = { a: what('a', a.tag), c: what('c', c.tag) }
      await launch(); await wait(45000); out.opened = { a: what('a', a.tag), c: what('c', c.tag) }
      go('c', c.first); await wait(30000); out.after = { a: what('a', a.tag), c: what('c', c.tag) }
      out.record = rows('a').slice(-24).map((one) => `${one.ordinal} ${one.type} ${one.payload.replace(/DO64\([^)]*\)/g, 'DO64(…)').slice(0, 150)}`)
      out.a = await said('a'); await shot(`${how}-meanwhile-a`); out.c = await said('c'); await shot(`${how}-meanwhile-c`)
      // A person writes a short word there: does what still waits go too, once, and in which order?
      const word = `${provider}-word${n}-a`; await send('a', scripted(word, `say ${finalFor(word)}`))
      await patiently('the word is answered', () => stages(word, 'a').includes('answer'), 60).catch((error) => (out.wordNever = error.message)); await wait(20000)
      out.afterAWord = { a: what('a', a.tag), order: rows('a').filter((one) => one.type === 'user_turn').slice(-3).map((one) => one.payload.match(/Walk (\S+)/)?.[1]) }
      out.aAfterAWord = await said('a'); await shot(`${how}-meanwhile-a-word`)
      await end('quit'); await launch(); await wait(25000); out.openedOnceMore = { a: what('a', a.tag) }; return out
    })
    if (parts.includes('fromagent')) {
    await runCase('how-long', async () => {
      const out = {}; let n = 0
      for (const delay of [0, 25, 100, 500]) {
        n += 1; const { first, tag } = await heldBehind('a', n); await set('a', { delay }); go('a', first)
        await patiently('its answer', () => rows('a').some((one) => one.type === 'assistant_message' && one.payload.includes(finalFor(tag))), 90); await set('a', { delay: 0 }); await wait(1500)
        const at = times('a', tag).asked[0]; out[`oneWay${delay}ms`] = { savedAfterTheModelWasAsked: mine('a', tag, 'user_turn').map((one) => one.at - at), sentAfter: mine('a', tag, 'message_unqueued').map((one) => one.at - at) }
      }
      return out
    })
    await runCase('killed-as-it-goes', async () => {
      const a = await heldBehind('a', 9), c = await heldBehind('c', 9), out = {}
      await set('a', { delay: 2500 }); go('a', a.first); const child = app.process()
      out.seen = inside('a', `for i in $(seq 1 300); do grep -q 'marker":"${a.tag}"' /var/log/walk-model.log && break; sleep 0.05; done; grep -c 'marker":"${a.tag}"' /var/log/walk-model.log`)
      const over = new Promise((done) => child.once('exit', done)); child.kill('SIGKILL'); await over; app = undefined; out.endedAt = now()
      out.atTheEnd = { a: what('a', a.tag), c: what('c', c.tag) }
      await set('a', { delay: 0 }); await wait(4000); await launch(); await wait(8000); go('c', c.first)
      await patiently('c has it', () => times('c', c.tag).done > 0, 90).catch((error) => (out.cNever = error.message)); await wait(45000)
      out.after = { a: what('a', a.tag), c: what('c', c.tag) }
      out.record = rows('a').slice(-60).filter((one) => /^(user_turn|message_|turn|assistant_message|tool_)/.test(one.type)).map((one) => `${one.ordinal} ${one.type} ${one.payload.replace(/DO64\([^)]*\)/g, 'DO64(…)').slice(0, 170)}`)
      out.a = await said('a'); await shot('killed-as-it-goes-a'); out.c = await said('c'); await shot('killed-as-it-goes-c'); return out
    })
    }
  }
  if (parts.includes('notes')) {
    await runCase('12-server-got-the-message-before-the-line-broke', async () => {
      const name = 'b', tag = `${provider}-ambiguous-delivery`
      const text = scripted(tag, `say ${finalFor(tag)}`)
      const observe = async () => ({
        standInReceived: stages(tag, name).includes('started'),
        serverAnswered: stages(tag, name).includes('answer'),
        recordedTurns: rows(name).filter((row) => row.type === 'user_turn' && row.payload.includes(`Walk ${tag} `)).length,
        draftStillPresent: await visible('prompt-input').first().inputValue().then((value) => value === text, () => null),
      })
      await open(name)
      await visible('prompt-input').first().fill(text)
      await set(name, { delayDown: 15000 })
      try {
        const pressed = await ui.press(`[data-cy=composer-band] ${byId('send-prompt')}`)
        await patiently('the stand-in received the message', () => stages(tag, name).includes('started'), 12)
        const before = await observe()
        await set(name, { drop: 'noticed', up: false, delayDown: null })
        await wait(8000)
        const whileCut = await observe()
        await shot('12-after-cut')
        await set(name, { up: true })
        await wait(25000)
        const after = await observe()
        await shot('12-reconnected')
        return { pressed, before, whileCut, after, cuts: (await line(name)).cuts.slice(-1), window: await said(name) }
      } finally { await set(name, { up: true, delayDown: null }) }
    })
    await runCase('0-seen-with-a-server', async () => {
      const out = {}, tag = `${provider}-shows`, file = `/home/walk/shelf/${tag}.html`
      await open('a')
      out.existingRow = (await windowOf().locator(byId(`open-session-${ui.conv.a}`)).first().textContent().catch(() => '')).trim()
      await ui.press(byId('new-conversation')); await ui.wait(1200); out.picked = await ui.pick(provider, serverLabel('a')); await ui.press(byId('model-picker-take')); await ui.wait(1500)
      out.ask = await ui.words(byId('choose-ask')); out.auto = await ui.words(byId('choose-auto')); await shot('0-ask-and-auto')
      out.leftMenu = (await windowOf().locator(byId(`open-session-${ui.conv.a}`)).first().innerText().catch(() => '(no row)')).replace(/\s+/g, ' '); out.menuNames = (await windowOf().locator('nav, aside').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 500)
      await send('a', scripted(tag, `run echo '<title>Fictional shelf plan</title><h1>Fictional shelf</h1>' > ${file} ;; call show_to_person ${JSON.stringify({ target: file, about: 'a made-up plan' })} ;; say ${finalFor(tag)}`))
      await patiently('it is shown', () => stages(tag, 'a').includes('answer'), 90).catch((error) => (out.noAnswer = error.message)); await wait(3000); out.underTheAnswer = (await said('a')).end.slice(-260); await shot('0-shown')
      out.opened = await ui.press(byId('rail-files')); if (out.opened === 'none') out.opened = await ui.pressWords('Files', 'nav'); await ui.wait(2500); out.filesPage = (await windowOf().locator(byId('files-page')).innerText({ timeout: 5000 }).catch(() => '')).replace(/\s+/g, ' ').slice(0, 900); out.fileListed = out.filesPage.includes(`${tag}.html`); await shot('0-files'); return out
    })
    await runCase('4-kept-document-and-5-file-from-finished-agent', async () => {
      const marker = `${provider}-team-document`
      const file = `/home/walk/shelf/${marker}.md`
      const title = 'Finish the fictional garden inventory'
      const tool = (name, args) => `call ${name} ${JSON.stringify(args)}`
      const run = async (name, tag, steps) => {
        await send(name, scripted(tag, [...steps, `say ${finalFor(tag)}`].join(' ;; ')))
        await patiently(tag, () => answersOf(name, tag).length > 0, 65)
        return rows(name).filter((row) => row.type === 'tool_result').at(-1)?.payload ?? ''
      }
      const take = await run('a', marker + '-take', [
        `run printf '%s\\n' ${marker} > ${file}`,
        tool('take_on_work', { title, brief: 'Keep the fictional inventory for the team.', definition_of_done: 'The inventory is kept.' }),
      ])
      const piece = /\bW\d+(?:\.\d+)+\b/.exec(take)?.[0]
      if (!piece) throw Error('Could not find the new piece in the take-on-work receipt: ' + take.slice(0, 240))
      const kept = await run('a', marker + '-keep', [tool('update_work', { piece, resources: [file] })])
      const resource = /res_[a-z0-9]{32}/i.exec(kept)?.[0]
      if (!resource) throw Error('Could not find the kept file in the update receipt: ' + kept.slice(0, 240))
      const out = { piece, kept: true }
      if (provider === 'claude') {
        const name = 'document-reader'
        await begin(name, 'c', 'ask')
        const tag = marker + '-ask'
        const asking = () => rows(name).filter((row) => row.type === 'permission_request').length
        const before = asking()
        await send(name, scripted(tag, [tool('read_document', { resource }), `say ${finalFor(tag)}`].join(' ;; ')))
        await patiently('the document read or permission question', () => answersOf(name, tag).length || asking() > before, 65)
        out.readInAsk = { permissionRequests: asking() - before, toolResult: rows(name).filter((row) => row.type === 'tool_result').at(-1)?.payload.slice(0, 420) }
        const path = /Kept file: `?([^"\\`]+?\.md)`?/.exec(out.readInAsk.toolResult ?? '')?.[1]
        if (path?.startsWith('/') && asking() === before) {
          const openTag = marker + '-read-bytes'
          await send(name, scripted(openTag, `read ${path} ;; say ${finalFor(openTag)}`))
          await patiently('native Read or a permission question', () => answersOf(name, openTag).length || asking() > before, 65)
          out.readInAsk.permissionRequests = asking() - before
          out.readInAsk.readBytes = answersOf(name, openTag).join(' ').includes(marker)
        }
        await shot('4-read-in-ask')
      }
      results.cases['4-document-in-ask'] = out.readInAsk
      const finished = await run('a', marker + '-finish', [tool('reply_to_parent', { piece, outcome: 'done', summary: 'The fictional inventory is kept.' })])
      out.finishReceipt = finished.slice(0, 500)
      const sent = await run('a', marker + '-send', [tool('message_agent', { agent: ui.conv.c, text: 'Here is the finished fictional inventory.', resources: [file] })])
      out.sentReceipt = sent.slice(0, 500)
      const delivered = await patiently('the file citation in the recipient turn', () => rows('c').find((row) => row.type === 'user_turn' && row.payload.includes('Here is the finished fictional inventory.') && /res_[a-z0-9]{32}/i.test(row.payload)), 65)
      const received = /res_[a-z0-9]{32}/i.exec(delivered.payload)[0]
      const read = await run('c', marker + '-read', [tool('read_document', { resource: received })])
      out.readReceipt = read.slice(0, 750)
      const recordedPath = /Kept file: `?([^"\\`]+?\.md)`?/.exec(read)?.[1]
      if (recordedPath?.startsWith('/')) {
        const contents = await run('c', marker + '-open', [`run cat -- '${recordedPath.replaceAll("'", "'\\''")}'`])
        out.readBytes = contents.includes(marker)
      }
      await shot('5-file-opened-on-server')
      return out
    })
  }
  if (parts.includes('handing')) {
    // A message waits behind a turn on a server. BroCrew ends hard once the agent there has it and before BroCrew has heard so.
    const counted = (tag) => scripted(tag, `run echo once >> /tmp/count-${tag} ;; wait 6 ;; say ${finalFor(tag)}`)
    const heldBehind = async (name, n) => { const first = `${provider}-first${n}-${name}`, tag = `${provider}-waits${n}-${name}`; await send(name, scripted(first, [held(first, 1), `say ${finalFor(first)}`].join(' ;; '))); await patiently('gate', () => inside(whereOf[name], `ls /tmp/w1-${first}`).startsWith('/tmp'), 60); await send(name, counted(tag)); await wait(1500); return { first, tag } }
    const mine = (name, tag, type) => rows(name).filter((one) => one.type === type && one.payload.includes(`Walk ${tag} `))
    const times = (name, tag) => ({ asked: receipts().filter((one) => one.marker === tag && one.server === whereOf[name] && one.stage === 'started').map((one) => one.at), done: Number(inside(whereOf[name], `cat /tmp/count-${tag} 2>/dev/null | wc -l`)) })
    await runCase('how-long', async () => {
      const out = {}; let n = 0
      for (const delay of [0, 25, 100, 500]) {
        n += 1; const { first, tag } = await heldBehind('b', n); await set('b', { delay }); go('b', first)
        await patiently('its answer', () => rows('b').some((one) => one.type === 'assistant_message' && one.payload.includes(finalFor(tag))), 90); await set('b', { delay: 0 }); await wait(1500)
        const at = times('b', tag).asked[0]; out[`oneWay${delay}ms`] = { savedAfterTheModelWasAsked: mine('b', tag, 'user_turn').map((one) => one.at - at), sentAfter: mine('b', tag, 'message_unqueued').map((one) => one.at - at) }
      }
      return out
    })
    for (const [label, delay] of [['killed-as-it-goes', 2500]]) await runCase(label, async () => {
      const a = await heldBehind('a', 9), c = await heldBehind('c', 9), out = {}
      await set('a', { delay }); go('a', a.first); const child = app.process()
      out.seen = inside('a', `for i in $(seq 1 300); do grep -q 'marker":"${a.tag}"' /var/log/walk-model.log && break; sleep 0.05; done; grep -c 'marker":"${a.tag}"' /var/log/walk-model.log`)
      const over = new Promise((done) => child.once('exit', done)); child.kill('SIGKILL'); await over; app = undefined; out.endedAt = now()
      const what = (name, tag) => ({ turns: mine(name, tag, 'user_turn').length, held: mine(name, tag, 'message_queued').length, endings: mine(name, tag, 'message_unqueued').map((one) => JSON.parse(one.payload).reason), ...times(name, tag) })
      out.atTheEnd = { a: what('a', a.tag), c: what('c', c.tag) }
      await set('a', { delay: 0 }); await wait(4000); await launch(); await wait(8000); go('c', c.first)
      await patiently('c has it', () => times('c', c.tag).done > 0, 90).catch((error) => (out.cNever = error.message)); await wait(45000)
      out.after = { a: what('a', a.tag), c: what('c', c.tag) }
      out.record = rows('a').slice(-60).filter((one) => /^(user_turn|message_|turn|assistant_message|tool_)/.test(one.type)).map((one) => `${one.ordinal} ${one.type} ${one.payload.replace(/DO64\([^)]*\)/g, 'DO64(…)').slice(0, 170)}`)
      out.a = await said('a'); await shot(`${label}-a`); out.c = await said('c'); await shot(`${label}-c`); return out
    })
  }
  if (parts.includes('ends')) {
    await ended('quit-in-the-middle', 'quit', 0.4, 150000)
    await ended('killed-in-the-middle', 'kill', 0.4, 150000)
    await ended('killed-after-the-last', 'kill', 0.97, 0)
    await ended('killed-after-the-last-30ms', 'kill', 0.97, 0, 30)
    await ended('killed-after-the-last-200ms', 'kill', 0.97, 0, 200)
  }
  if (parts.includes('sleep')) {
    // The computer sleeps in the middle: BroCrew stands still, the line is dead and nobody told the server.
    await runCase('sleep-in-the-middle', async () => {
      const places = ['a', 'b', 'c'], tags = await worked(places); await Promise.all(places.map((name) => done(name, tags[name]))); await wait(1500)
      for (const where of places) await set(where, { up: true, rate: 150000, delay: 20, cut: { at: Math.round(HEAD + { a: 0.3, b: 0.6, c: 0.9 }[where] * size), mode: 'silent' } })
      const at = async () => (await line('b')).cuts.at(-1)?.how === 'silent' && (await line('a')).cuts.at(-1)?.how === 'silent'
      await patiently('both cut', at, 130); const pid = app.process().pid, all = execFileSync('ps', ['-o', 'pid=', '--ppid', String(pid)], { encoding: 'utf8' }).split(/\s+/).filter(Boolean).map(Number)
      for (const one of [pid, ...all]) try { process.kill(one, 'SIGSTOP') } catch {}
      await wait(120000); for (const one of [...all, pid]) try { process.kill(one, 'SIGCONT') } catch {}
      for (const where of places) await set(where, { up: true, rate: 0, delay: 0, cut: null })
      const out = {}; for (const name of places) { await patiently('the end', () => recorded(name, tags[name]).endings.length > 0, 200).catch(() => {}); await wait(3000); const r = recorded(name, tags[name]); out[name] = { whole: whole(r), ...r } }
      out.a.window = await said('a'); return out
    })
  }
  if (parts.includes('busy')) {
    // Its agent goes on working while the line breaks, and more happens between the breaks.
    await runCase('still-working', async () => {
      const places = ['a', 'b', 'c'], total = N + 24, tags = await worked(places, { after: (tag) => [`run touch /tmp/w2-${tag}; echo half`, ...Array.from({ length: 24 }, (_, i) => `run sleep 4; echo out-${pad(N + 1 + i)}; head -c 9000 /dev/urandom | base64 -w0; echo; echo end-${pad(N + 1 + i)}`)] })
      for (const name of places) await patiently('half', () => inside(name, `ls /tmp/w2-${tags[name]}`).startsWith('/tmp'), 200)
      const met = await Promise.all(places.map((name, i) => meet(name, tags[name], [[cut(0.4)], [cut(0.6, 'silent')], [cut(0.7, 'mute'), cut(0.4)]][i])))
      const out = {}; places.forEach((name, i) => { const r = recorded(name, tags[name], total); out[name] = { ...met[i], whole: whole(r), ...r } }); out.a.window = await said('a'); return out
    })
    // Five conversations of one server are handed over in one go; the line breaks in the middle of all of them, twice.
    await runCase('five-at-once', async () => {
      for (const name of ['a2', 'a3', 'a4', 'a5']) await begin(name, 'a')
      const places = ['a', 'a2', 'a3', 'a4', 'a5'], tags = await worked(places); await Promise.all(places.map((name) => done(name, tags[name]))); await wait(1500)
      const met = await meet('a', tags.a, [cut(1.5), cut(2.6), cut(0.5)]), out = { met }
      for (const name of places) { await patiently('the end', () => recorded(name, tags[name]).endings.length > 0, 100).catch(() => {}); const r = recorded(name, tags[name]); out[name] = { whole: whole(r), ...r } }
      return out
    })
  }
  if (parts.includes('words')) {
    // Words written before BroCrew has noticed that the line is dead.
    await runCase('words-meanwhile', async () => {
      const places = ['a', 'b', 'c'], tags = await worked(places, { silently: true }), next = {}
      for (const name of places) { next[name] = `${tags[name]}-next`; next[`${name}how`] = await send(name, scripted(next[name], `say ${finalFor(next[name])}`)).catch((error) => error.message) }
      await Promise.all(places.map((name) => done(name, tags[name]))); await wait(1500)
      const met = await Promise.all(places.map((name, i) => meet(name, tags[name], [[cut(0.5)], [cut(0.6, 'mute')], [cut(0.99, 'mute'), cut(0.5, 'silent')]][i])))
      const out = { next }; for (const [i, name] of places.entries()) { await patiently('next', () => stages(next[name], name).includes('answer'), 150).catch(() => {}); await wait(3000); const r = recorded(name, tags[name]), all = rows(name); out[name] = { ...met[i], whole: whole(r), ...r, nextAsked: stages(next[name], name).filter((one) => one === 'started').length, nextShown: all.filter((one) => one.type === 'assistant_message' && one.payload.includes(finalFor(next[name]))).length, window: await said(name) } }
      return out
    })
  }
  if (parts.includes('restart')) {
    // What a person sees, step by step: a had finished as the server's program started again, b had finished as the whole server started again, c was still at work as the program started again.
    await runCase('restart-as-a-person-sees-it', async () => {
      const places = ['a', 'b', 'c'], out = { steps: {} }, tags = {}; round += 1
      const look = async (when) => { out.steps[when] = {}; for (const name of places) { const one = await said(name); one.end = one.end.slice(-300); one.sideList = (await windowOf().locator(byId(`open-session-${ui.conv[name]}`)).first().innerText().catch(() => '')).replace(/\s+/g, ' '); out.steps[when][name] = one; await shot(`restart-${when}-${name}`) } }
      const program = (where, what) => inside(where, `for u in $(cd /home/walk/.config/systemd/user; ls brocrew*.service); do runuser -u walk -- env XDG_RUNTIME_DIR=/run/user/$(id -u walk) systemctl --user ${what} $u; done`)
      for (const name of places) { const tag = (tags[name] = `${provider}-restart-${name}`); await send(name, scripted(tag, [held(tag, 1), ...some(1, 6, 1).map((one) => one.replace(/^run /, 'run echo written >> /home/walk/shelf/night.txt; ')), ...(name === 'c' ? [held(tag, 2)] : []), `say ${finalFor(tag)}`].join(' ;; '))) }
      for (const name of places) await patiently('gate', () => inside(name, `ls /tmp/w1-${tags[name]}`).startsWith('/tmp'), 60)
      await look('1-before-leaving'); for (const name of places) await set(name, { up: false, cut: null, drop: 'noticed' }); await wait(3000); await look('2-server-away')
      for (const name of places) go(name, tags[name]); await done('a', tags.a); await done('b', tags.b); await patiently('c half', () => inside('c', `ls /tmp/w2-${tags.c}`).startsWith('/tmp'), 120); await wait(3000)
      out.filesBefore = places.map((name) => inside(name, 'wc -l < /home/walk/shelf/night.txt')); program('a', 'restart'); program('c', 'restart'); docker('restart', '-t', '10', serverName('b'))
      const port = docker('port', serverName('b'), '22/tcp').trim().split('\n')[0].split(':').at(-1); await patiently('b is up', () => inside('b', 'systemctl is-active ssh.service') === 'active', 60); await wait(8000)
      out.programs = places.map((name) => program(name, 'is-active')); for (const name of places) await set(name, { up: true, ...(name === 'b' ? { port: Number(port) } : {}) })
      for (const name of places) await patiently('back', () => rows(name).slice(-6).some((one) => one.type === 'turn' || one.type === 'status'), 100).catch(() => {}); await wait(45000); await look('3-back-again')
      out.details = {}; for (const name of places) { await open(name); await windowOf().locator(byId('transcript')).getByText('Details', { exact: true }).last().click({ timeout: 4000 }).catch(() => {}); await ui.wait(700); out.details[name] = (await windowOf().locator(byId('transcript')).innerText()).replace(/\s+/g, ' ').slice(-420); await shot(`restart-4-details-${name}`) }
      write('restart-so-far.json', out); await ui.pressWords('Waiting on you'); await ui.wait(2000); out.waitingOnYou = (await windowOf().locator('main').first().innerText().catch(() => '')).replace(/DO64\([^)]*\)/g, '').replace(/\s+/g, ' ').slice(0, 900); await shot('restart-5-waiting-on-you'); await ui.pressWords('Conversation'); await ui.wait(1000)
      out.filesAfter = places.map((name) => inside(name, 'wc -l < /home/walk/shelf/night.txt'))
      for (const name of places) { const tag = `${tags[name]}-next`; await send(name, scripted(tag, 'recall')).catch((error) => (out[`${name}Took`] = error.message)); await patiently('next', () => stages(tag, name).includes('answer'), 90).catch((error) => (out[`${name}NoAnswer`] = error.message)) }
      await wait(5000); await look('6-written-again'); for (const name of places) { const r = recorded(name, tags[name], 6); out[name] = { missing: r.results.missing, answers: r.answers, endings: r.endings, asked: r.asked, types: r.types }; const answer = rows(name).filter((one) => one.type === 'assistant_message').at(-1); out[name].saysItKnows = answer?.payload.replace(/[A-Za-z0-9+/=]{60,}/g, '…').slice(0, 900) } return out
    })
  }
  if (parts.includes('delete')) {
    // Deleted while its server is away. a: two at once, BroCrew stays open; b: BroCrew is closed in between; c: the server is removed before it is back.
    const note = () => { const file = join(root, provider, 'data', 'left-on-servers.json'); return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : 'no file' }
    const running = (where) => inside(where, "ps -u walk -o comm= | grep -cE '^(claude|codex|sleep)' || true; ps -u walk -o comm= | sort | uniq -c | tr '\\n' ';'").replace('\n', ' | ')
    const works = (where) => Number(inside(where, "ps -u walk -o comm= | grep -cx sleep || true"))
    const wordsLeft = (word) => { try { return execFileSync('grep', ['-rlaF', word, join(root, provider, 'data')], { encoding: 'utf8' }).trim().split('\n').map((one) => one.split('/data/')[1]) } catch { return [] } }
    const kill = async (name) => {
      await open(name); await ui.wait(600); const from = now(), pressed = [await ui.press(byId('delete-conversation'))]; await patiently('the delete sheet', () => visible('delete-confirm').count(), 20)
      await windowOf().evaluate(() => { for (const one of document.querySelectorAll('[data-cy=delete-tick]')) if (!one.checked) one.click() }); await ui.wait(300); if (name === 'a') await shot('delete-sheet')
      pressed.push(await ui.press(byId('delete-confirm'))); const at = now(); await patiently('deleted', () => windowOf().evaluate((id) => document.querySelector(`[data-cy="open-session-${id}"]`) === null, ui.conv[name]), 60).catch((error) => pressed.push(error.message)); const took = now() - at
      await ui.wait(400); const says = await windowOf().evaluate(() => [...document.querySelectorAll('[data-cy=delete-not-done],[data-cy=delete-refusal],[data-cy=delete-records-kept],[data-cy=delete-removed]')].map((e) => e.innerText)); await ui.press(byId('delete-close')); return { pressed, goneAfterMs: took, says, rows: rows(name).length }
    }
    const atWork = async (name, where) => { const tag = `${provider}-secretplum-${name}`; await send(name, scripted(tag, `run sleep 3000 ;; say ${finalFor(tag)}`)); return tag }
    for (const how of ['noticed', 'silent']) await runCase(`deleted-${how}`, async () => {
      const names = how === 'noticed' ? { a: 'a', a2: 'a', b: 'b', c: 'c' } : { a3: 'a', b3: 'b' }, out = { how, deleted: {} }
      for (const [name, where] of Object.entries(names)) if (!ui.conv[name]) await begin(name, where)
      for (const [name, where] of Object.entries(names)) await atWork(name, where); const places = [...new Set(Object.values(names))]
      for (const where of places) await patiently(`${where} at work`, () => works(where) === Object.values(names).filter((one) => one === where).length, 60); await wait(1500); out.before = places.map(running)
      for (const where of places) await set(where, { up: false, cut: null, drop: how }); await wait(how === 'noticed' ? 4000 : 500)
      for (const name of Object.keys(names)) out.deleted[name] = await kill(name)
      await wait(3000); out.note = note(); out.whileAway = places.map(running); await shot(`delete-${how}-away`); out.wordsWhileAway = wordsLeft('secretplum')
      if (places.includes('c')) {
        await showServer('c'); await button('server-remove'); await button('server-remove-confirm'); await patiently('c is removed', async () => !(await checkpoint()).some((one) => one.name === serverLabel('c')), 90).catch((error) => (out.removal = error.message)); await patiently('c has no note', () => !JSON.stringify(note()).includes('"c"') && (note().left ?? []).length <= 3, 60).catch(() => {}); out.noteAfterRemoval = note()
      }
      await set('a', { up: true, cut: null }); const back = now(); await patiently('a is quiet', () => works('a') === 0, 150).then(() => (out.aStoppedAfterMs = now() - back), (error) => (out.a = error.message))
      await end('quit'); await wait(3000); out.bWhileClosed = running('b'); out.noteWhileClosed = note(); await set('b', { up: true, cut: null }); await wait(2000); await launch(); const opened = now(); await patiently('b is quiet', () => works('b') === 0, 150).then(() => (out.bStoppedAfterMs = now() - opened), (error) => (out.b = error.message))
      await wait(8000); out.after = places.map(running); out.note2 = note(); out.words = wordsLeft('secretplum'); out.rows = Object.keys(names).map((name) => rows(name).length)
      out.listed = await windowOf().evaluate((ids) => ids.filter((id) => document.querySelector(`[data-cy="open-session-${id}"]`)), Object.values(names).length ? Object.keys(names).map((name) => ui.conv[name]) : [])
      await ui.pressWords('Find a conversation'); await ui.wait(1200); await windowOf().keyboard.type('secretplum'); await ui.wait(4000); out.search = (await windowOf().locator('body').innerText()).includes('No ') ? 'nothing found' : 'see picture'; await shot(`delete-${how}-search`); await windowOf().keyboard.press('Escape'); await ui.wait(500)
      if (places.includes('c')) out.cRunsOn = running('c'); return out
    })
  }
  if (parts.includes('luck')) {
    // One very large piece, between two small ones.
    for (const mb of [1, 20, 100]) await runCase(`large-${mb}`, async () => {
      const places = ['a'], tag = (await worked(places, { steps: [...some(1, 2), `run echo out-0003; head -c ${mb * 1000000} /dev/zero | tr '\\0' x; echo; echo end-0003`, ...some(4, 6)] })).a
      await done('a', tag); await wait(1500); const before = inside('a', "ps -u walk -o rss=,comm= | sort -n | tail -3 | tr '\n' ';'"); const met = await meet('a', tag, [], 0), r = recorded('a', tag, 6)
      return { met, before, conns: (await line('a')).conns.slice(-2), whole: whole(r), ...r, window: await said('a') }
    })
    // Its program on the server is started again, or killed, while the answer waits there.
    await runCase('server-program', async () => {
      const places = ['b', 'c'], tags = await worked(places); await Promise.all(places.map((name) => done(name, tags[name]))); await wait(1500)
      const units = inside('b', "runuser -u walk -- env XDG_RUNTIME_DIR=/run/user/$(id -u walk) systemctl --user list-units --no-legend --type=service | grep -i brocrew | awk '{print $1}'")
      const restarted = inside('b', `runuser -u walk -- env XDG_RUNTIME_DIR=/run/user/$(id -u walk) systemctl --user restart ${units.split('\n')[0]}; echo $?`)
      const files = inside('c', "find /home/walk/.brocrew -newermt '-10 minutes' -type f -size +0 -printf '%s %P\n' | grep -v node_modules | sort -rn | head -12")
      const killed = inside('c', "for u in $(cd /home/walk/.config/systemd/user; ls brocrew*.service); do p=$(runuser -u walk -- env XDG_RUNTIME_DIR=/run/user/$(id -u walk) systemctl --user show -p MainPID --value $u); kill -9 $p && echo $p; done")
      const met = await Promise.all(places.map((name) => meet(name, tags[name], []))), out = { units, restarted, killed, files }
      for (const [i, name] of places.entries()) { const r = recorded(name, tags[name]); out[name] = { ...met[i], whole: whole(r), ...r, window: await said(name) }; await shot(`server-program-${name}`) }
      return out
    })
    // The server's disk is all but full: once only as BroCrew comes back, once already while its agent works.
    for (const early of [false, true]) await runCase(early ? 'disk-full-all-along' : 'disk-full-at-the-end', async () => {
      const fill = () => inside('c', 'dd if=/dev/zero of=/home/walk/fill bs=64k 2>/dev/null; truncate -s -128k /home/walk/fill; df -k /home/walk | tail -1')
      const tag = `${provider}-disk-${early}`; await send('c', scripted(tag, [held(tag, 1), ...some(1, N), `say ${finalFor(tag)}`].join(' ;; '))); await patiently('gate', () => inside('c', `ls /tmp/w1-${tag}`).startsWith('/tmp'), 60)
      await set('c', { up: false, drop: 'noticed' }); const out = {}; if (early) out.disk = fill(); go('c', tag); await done('c', tag).catch((error) => (out.notDone = error.message)); await wait(1500); if (!early) out.disk = fill()
      const met = await meet('c', tag, [cut(0.5), cut(0.8, 'mute')]); inside('c', 'rm /home/walk/fill'); const r = recorded('c', tag); return { ...out, met, whole: whole(r), ...r, window: await said('c') }
    })
    // One line of the answer arrives broken: whether BroCrew asks again.
    await runCase('broken-line', async () => {
      const tag = (await worked(['a'])).a; await done('a', tag); await wait(1500); writeFileSync(join(root, 'garble'), 'once')
      const met = await meet('a', tag, []), out = { garbled: !existsSync(join(root, 'garble')), met }, r = recorded('a', tag); Object.assign(out, { whole: whole(r), ...r, window: await said('a') }); await shot('broken-line')
      if (!r.endings.length) { await set('a', { drop: 'noticed' }); out.afterAnotherBreak = await patiently('the end', () => recorded('a', tag).endings.length > 0, 120).then(() => whole(recorded('a', tag)), (error) => error.message) }
      return out
    })
  }
  if (parts.includes('people')) {
    // Its agent asks for permission while BroCrew is away; the line breaks as BroCrew hears of it.
    await runCase('open-question', async () => {
      const names = { a: 'qa', b: 'qb', c: 'qc' }, tags = {}, out = {}; for (const [where, name] of Object.entries(names)) await begin(name, where, 'ask')
      for (const name of Object.values(names)) { tags[name] = `${provider}-ask-${name}`; await send(name, scripted(tags[name], `wait 30 ;; ${provider === 'codex' ? 'out' : 'run'} touch /tmp/asked-${name}; echo once >> /tmp/count-${name} ;; say ${finalFor(tags[name])}`)) }
      await wait(2000); for (const where of ['a', 'b', 'c']) await set(where, { up: false, cut: null, drop: 'noticed' }); await wait(50000)
      const met = await Promise.all([breaks('qa', [cut(0), cut(0.004)]), breaks('qb', [cut(0, 'mute'), cut(0.002)]), breaks('qc', [cut(0.002, 'silent')])])
      for (const [i, [where, name]] of Object.entries(names).entries()) {
        const one = (out[name] = { ...met[i] }), asks = () => rows(name).filter((row) => row.type === 'permission_request').length
        await patiently('the question', () => asks() > 0, 100).catch((error) => (one.asked = error.message)); await open(name); await ui.wait(4000); one.cards = await visible('permission-card').count(); one.recordedQuestions = asks(); await shot(`question-${name}`)
        one.allowed = await ui.press(byId('permission-allow')); await patiently('answer', () => stages(tags[name], where).includes('answer'), 60).catch((error) => (one.noAnswer = error.message)); await wait(3000)
        one.ran = inside(where, `cat /tmp/count-${name} | wc -l`); one.answers = rows(name).filter((row) => row.type === 'assistant_message' && row.payload.includes(finalFor(tags[name]))).length; one.window = await said(name)
      }
      return out
    })
    // A person stops, archives or uses Emergency stop while much waits there and its agent still works.
    await runCase('stopped-meanwhile', async () => {
      const places = ['a', 'b', 'c'], tags = await worked(places, { after: (tag) => held(tag, 2) }), out = {}
      for (const name of places) await patiently('half', () => inside(name, `ls /tmp/w2-${tags[name]}`).startsWith('/tmp'), 240)
      await open('a'); await ui.wait(800); out.stop = await ui.press(byId('interrupt-session')); await ui.wait(1500); await open('b'); await ui.wait(800); out.archive = await ui.press(byId('archive-conversation')); await ui.wait(2500); await shot('stopped-archived')
      await ui.press(byId('pause-more')); await ui.wait(500); out.emergency = [await ui.press(byId('emergency-stop'))]; await ui.wait(500); out.emergency.push(await ui.press(byId('emergency-stop'))); await wait(12000); await shot('stopped-emergency')
      const met = await Promise.all([breaks('a', [cut(0.5)]), breaks('b', [cut(0.5)]), breaks('c', [cut(0.6, 'mute')])]); await wait(75000)
      places.forEach((name, i) => { const r = recorded(name, tags[name]); out[name] = { ...met[i], status: status(name), stepsWhole: !r.commands.missing && !r.results.missing && !r.commands.doubled.length, ...r } })
      out.resumed = await ui.press(byId('pause')); await ui.wait(2500); for (const name of ['a', 'c']) out[name].window = await said(name); await shot('stopped-after'); return out
    })
    // A second BroCrew, with its own data, on the same server; both lines break.
    await runCase('two-brocrews', async () => {
      const first = { app, page: ui.page }, tag1 = {}, out = {}; const other = { a: 'xa' }
      whose = `${provider}-second`; mkdirSync(join(root, whose), { recursive: true }); await launch(); const second = { app, page: ui.page }; await configure('a'); await begin('xa', 'a')
      const as = (one, folder) => { app = one.app; ui.pointAt(one.page); whose = folder }
      const steps = [...some(1, N)]; const tags = { a: `${provider}-two-a`, xa: `${provider}-two-xa` }
      await send('xa', scripted(tags.xa, [held(tags.xa, 1), ...steps, `say ${finalFor(tags.xa)}`].join(' ;; '))); as(first); await send('a', scripted(tags.a, [held(tags.a, 1), ...steps, `say ${finalFor(tags.a)}`].join(' ;; ')))
      for (const name of ['a', 'xa']) await patiently('gate', () => inside('a', `ls /tmp/w1-${tags[name]}`).startsWith('/tmp'), 60)
      await set('a', { up: false, drop: 'noticed' }); for (const name of ['a', 'xa']) go('a', tags[name]); for (const name of ['a', 'xa']) await done(name, tags[name]); await wait(1500)
      out.cuts = (await breaks('a', [cut(0.5), cut(0.7), cut(0.4, 'mute')])).cuts
      for (const [name, one, folder] of [['a', first, undefined], ['xa', second, `${provider}-second`]]) { as(one, folder); await patiently('the end', () => recorded(name, tags[name]).endings.length > 0, 120).catch(() => {}); await wait(3000); const r = recorded(name, tags[name]); out[name] = { whole: whole(r), ...r, others: rows(name).filter((row) => row.payload.includes(name === 'a' ? tags.xa : `${tags.a} `)).length, window: await said(name) } }
      await second.app.close(); as(first); return out
    })
  }
  if (parts.includes('mydisk')) {
    // The disk under BroCrew's own record is full as the answers arrive; later there is room again, then BroCrew is opened again.
    await runCase('my-disk-full', async () => {
      const places = ['a', 'b', 'c'], tags = await worked(places), fill = join(root, provider, 'data', 'fill'), out = {}; await Promise.all(places.map((name) => done(name, tags[name]))); await wait(1500)
      try { execFileSync('dd', ['if=/dev/zero', `of=${fill}`, 'bs=16k'], { stdio: 'ignore' }) } catch {}
      out.free = execFileSync('df', ['-k', '--output=avail', fill], { encoding: 'utf8' }).trim().split('\n').at(-1)
      if (!execFileSync('df', ['--output=target', fill], { encoding: 'utf8' }).includes(join(provider, 'data'))) throw new Error('BroCrew has no disk of its own here')
      const look = (when) => { out[when] = Object.fromEntries(places.map((name) => { try { const r = recorded(name, tags[name]); return [name, { whole: whole(r), missing: r.results.missing, doubled: r.results.doubled, endings: r.endings }] } catch (error) { return [name, String(error.message).slice(0, 120)] } })) }
      for (const where of places) await set(where, { up: true, cut: null }); await wait(75000); look('whileFull'); await shot('my-disk-full')
      out.windowWhileFull = await usable(places); execFileSync('rm', [fill]); out.wholeWithoutReopening = await caughtUp(places, tags); look('roomAgain'); out.windowAfter = await usable(places); await shot('my-disk-room-again'); await end('quit').catch((error) => (out.quit = error.message)); await launch(); await wait(75000)
      for (const name of places) { const r = recorded(name, tags[name]); out[name] = { whole: whole(r), ...r, window: await said(name) } }
      await shot('my-disk-after'); return out
    })
  }
  if (parts.includes('gap')) {
    // The disk under BroCrew is full for half a minute while its agents work, then there is room again and they go on. a: connected all along; b: just met again; c: the line breaks once more after the gap.
    await runCase('my-disk-full-for-a-while', async () => {
      const places = ['a', 'b', 'c'], total = 40, out = {}, tags = {}, fill = join(root, provider, 'data', 'fill'); round += 1
      for (const name of places) { const tag = (tags[name] = `${provider}-gap-${name}`); await send(name, scripted(tag, [held(tag, 1), ...some(1, total, 4).map((one) => one.replace(/^run /, 'run sleep 3; ')), `say ${finalFor(tag)}`].join(' ;; '))) }
      for (const name of places) await patiently('gate', () => inside(name, `ls /tmp/w1-${tags[name]}`).startsWith('/tmp'), 60)
      await set('b', { up: false, cut: null, drop: 'noticed' }); await set('c', { up: false, cut: null, drop: 'noticed' }); for (const name of places) go(name, tags[name]); await wait(15000); await set('b', { up: true }); await set('c', { up: true })
      for (const name of places) await patiently('met again', () => recorded(name, tags[name], total).results.missing.startsWith('1-') === false, 90).catch(() => {})
      out.full = fillUp(); await wait(25000); out.atTheEndOfFull = brief(places, tags, total); out.windowWhileFull = await usable(places); await shot('gap-full'); room(); await wait(20000); await set('c', { drop: 'noticed' }); await wait(20000); out.fortySecondsAfter = brief(places, tags, total); out.windowAfterRoom = await usable(places)
      for (const name of places) await done(name, tags[name]).catch(() => {}); out.wholeAfterTheAgentsEnded = await caughtUp(places, tags, total); out.beforeReopening = brief(places, tags, total); out.windowAtTheEnd = await usable(places); await shot('gap-before-reopening');
      await end('quit').catch((error) => (out.quit = error.message)); await launch(); await wait(75000)
      for (const name of places) { const r = recorded(name, tags[name], total); out[name] = { whole: whole(r), ...r, window: await said(name) } } await shot('gap-after'); return out
    })
  }
  if (parts.includes('slowcall')) {
    // The agent waits on a slow call of a tool on this side while BroCrew's disk is full for 85 s. d1: the call began before (a quick one beside it ends while it is full); d2: it begins while it is full.
    await runCase('a-slow-call-while-the-disk-is-full', async () => {
      const log = join(proof, provider, 'slow-tool.log'), names = { d1: 'a', d2: 'b' }, tags = {}, out = {}, calls = () => { try { return readFileSync(log, 'utf8').trim().split('\n').map((one) => JSON.parse(one)) } catch { return [] } }
      const failedWrites = () => { try { const all = readFileSync(join(proof, provider, 'app-said.log'), 'utf8'); return Object.fromEntries(Object.keys(names).map((name) => [name, all.split('\n').filter((one) => one.includes('write failed') && one.includes(ui.conv[name])).length])) } catch { return 'no log' } }
      const { spawn } = await import('node:child_process'); const slow = spawn(process.execPath, [join(repo, 'apps/desktop/measure/multi-server-walk/slow-tool.mjs'), '2390', log], { stdio: 'ignore' }); await wait(1000)
      out.registered = JSON.stringify(await windowOf().evaluate(() => window.api.runtime.registerExternalMcpServer({ name: 'slow', url: 'http://127.0.0.1:2390/mcp', reach: 'everyone' }))).slice(0, 200)
      for (const [name, where] of Object.entries(names)) await begin(name, where)
      for (const name of Object.keys(names)) { const tag = (tags[name] = `${provider}-slow-${name}`); await send(name, scripted(tag, [held(tag, 1), name === 'd1' ? 'slow 40:quick-d1 170:slow-d1' : 'slow 120:slow-d2', ...some(1, 12, 2), `say ${finalFor(tag)}`].join(' ;; '))) }
      // Another conversation goes on writing, so that what the database still had of its own is used up.
      await send('c', scripted(`${provider}-slow-noise`, [...Array.from({ length: 40 }, (_, i) => `tell 300 noise-${pad(i + 1)} sleep 1`), 'say Enough.'].join(' ;; ')))
      for (const name of Object.keys(names)) await patiently('gate', () => inside(whereOf[name], `ls /tmp/w1-${tags[name]}`).startsWith('/tmp'), 60)
      go('a', tags.d1); await patiently('d1 calls', () => calls().some((one) => one.call === 'slow-d1'), 60); await wait(10000); out.full = fillUp(); const from = now(); await wait(12000); go('b', tags.d2)
      await wait(60000); out.failedWritesWhileFull = failedWrites(); out.whileFull = { calls: calls(), window: await usable(Object.keys(names)), record: brief(Object.keys(names), tags, 12) }; await shot('slow-call-full'); await wait(Math.max(0, 85000 - (now() - from))); room(); out.fullForMs = now() - from
      out.wholeWithoutReopening = await caughtUp(Object.keys(names), tags, 12, 240); await wait(5000); out.calls = calls(); out.windowAfter = await usable(Object.keys(names)); await shot('slow-call-after')
      for (const name of Object.keys(names)) { const r = recorded(name, tags[name], 12), all = rows(name); out[name] = { whole: whole(r), ...r, realAnswers: all.filter((one) => one.type === 'tool_result' && /Real answer of slow-/.test(one.payload)).length, lostWords: all.filter((one) => /was lost during this call|link was interrupted/.test(one.payload)).map((one) => one.payload.slice(0, 260)), toldTheAgent: inside(whereOf[name], `grep -aoE 'Real answer of slow-d[12]|connection to BroCrew was lost[^\"]{0,80}' /var/log/walk-model.log | sort | uniq -c | head`), toldAfterTheCall: inside(whereOf[name], `grep -a 'slow-${name}' /var/log/walk-model.log | grep -aE 'answered: ' | cut -c1-900 | head -3`), window: await said(name) } }
      out.failedWrites = failedWrites(); slow.kill(); return out
    })
  }
  if (parts.includes('flaps')) {
    // A little room now and then under BroCrew while the answers arrive, then room for good.
    await runCase('a-little-room-now-and-then', async () => {
      const places = ['a', 'b', 'c'], tags = await worked(places), out = {}; await Promise.all(places.map((name) => done(name, tags[name]))); await wait(1500); out.full = fillUp()
      const till = now() + 60000; for (const where of places) await set(where, { up: true, cut: null }); let n = 0
      while (now() < till) { n += 1; execFileSync('truncate', ['-s', `-${[8, 24, 12, 48, 16][n % 5]}K`, fillFile()]); await wait(700 + (n % 3) * 500); try { execFileSync('dd', ['if=/dev/zero', `of=${fillFile()}`, 'bs=4k', 'oflag=append', 'conv=notrunc'], { stdio: 'ignore' }) } catch {} await wait(1200) }
      out.flaps = n; out.whileFull = brief(places, tags); out.windowWhileFull = await usable(places); room(); out.wholeWithoutReopening = await caughtUp(places, tags); out.beforeReopening = brief(places, tags); out.windowAfter = await usable(places)
      await end('quit').catch((error) => (out.quit = error.message)); await launch(); await wait(40000); for (const name of places) { const r = recorded(name, tags[name]); out[name] = { whole: whole(r), ...r, window: await said(name) } } return out
    })
  }
  if (parts.includes('fullopen')) {
    // Full while the answers arrive, BroCrew quit and opened while it is still full, then room.
    await runCase('opened-while-still-full', async () => {
      const places = ['a', 'b', 'c'], tags = await worked(places), out = {}; await Promise.all(places.map((name) => done(name, tags[name]))); await wait(1500); out.full = fillUp()
      for (const where of places) await set(where, { up: true, cut: null }); await wait(40000); out.whileFull = brief(places, tags); let from = now()
      const one = app; await Promise.race([end('quit'), wait(45000).then(() => { throw new Error('did not quit in 45 s') })]).catch(async (error) => { out.quit = error.message; app = one; await end('kill').catch(() => {}) }); out.quitMs = now() - from; from = now()
      await launch().then(() => (out.openedMs = now() - from), async (error) => { out.openWhileFull = cleanText(error.message).slice(0, 300); await end('kill').catch(() => {}) })
      if (app) { await wait(40000); out.stillFull = brief(places, tags); out.windowWhileFull = await usable(places); await shot('opened-while-full') } else await shot('opened-while-full')
      room(); if (!app) await launch(); out.wholeAfterRoom = await caughtUp(places, tags); out.windowAfter = await usable(places); await shot('opened-while-full-after'); for (const name of places) { const r = recorded(name, tags[name]); out[name] = { whole: whole(r), ...r, window: await said(name) } } return out
    })
  }
  if (parts.includes('update')) {
    // What waits on the server was kept by the build before; BroCrew comes back as this one and puts its own program there.
    const program = (where) => inside(where, 'cd /home/walk/.brocrew && find . -name server.mjs -maxdepth 3 | xargs sha256sum | cut -c1-12')
    await runCase('update', async () => {
      const places = ['a', 'b', 'c'], tags = await worked(places); await Promise.all(places.map((name) => done(name, tags[name]))); await wait(1500)
      const out = { before: places.map(program) }; await end('quit'); build = process.env.WALK_NEW ?? repo
      await set('a', { up: true, cut: { at: Math.round(HEAD + 0.5 * size), mode: 'noticed', stay: true } }); await set('b', { up: true, rate: Math.round(size / 75), delay: 20, cut: null }); await set('c', { up: true, cut: null })
      await launch(); for (const name of places) await patiently('the end', () => recorded(name, tags[name]).endings.length > 0, 160).catch(() => {})
      await wait(8000); await set('b', { rate: 0, delay: 0 }); await wait(45000); for (const name of places) { const r = recorded(name, tags[name]); out[name] = { whole: whole(r), ...r, window: await said(name) }; await shot(`update-${name}`) }
      out.after = places.map(program); out.cuts = (await line('a')).cuts.slice(-2); return out
    })
    // Both ways round, a break as on any day.
    await trial('after-the-update', three(cut(0.5), cut(0.9, 'silent'), cut(0.6, 'mute')))
  }
  if (parts.includes('stays')) {
    // BroCrew comes back with another program for the server while much waits in the one there, and the line breaks: silent or noticed, at the start or in the middle, once or four times.
    const program = (where) => inside(where, 'cd /home/walk/.brocrew && find . -name server.mjs -maxdepth 3 | xargs sha256sum | cut -c1-12')
    const service = (where) => inside(where, 'for u in $(cd /home/walk/.config/systemd/user; ls brocrew*.service); do runuser -u walk -- env XDG_RUNTIME_DIR=/run/user/$(id -u walk) systemctl --user show -p MainPID --value $u; done')
    const lineOf = () => { try { return readFileSync(join(root, provider, 'data', 'logs', 'brocrew.log'), 'utf8').split('\n') } catch { return [] } }
    for (const [label, plan] of [
      ['stays-silent-start-silent-middle-four-breaks', three(cut(0.02, 'silent'), cut(0.5, 'silent'), [cut(0.3), cut(0.5), cut(0.2), cut(0.6)])],
      ['stays-noticed-start-noticed-middle-four-silent', three(cut(0.02), cut(0.5), [cut(0.3, 'silent'), cut(0.5, 'silent'), cut(0.2, 'silent'), cut(0.6, 'silent')])],
    ]) await runCase(label, async () => {
      const places = ['a', 'b', 'c'], tags = await worked(places); await Promise.all(places.map((name) => done(name, tags[name]))); await wait(1500)
      const seen = Object.fromEntries(places.map((name) => [name, [`0 s ${program(name)} pid ${service(name)}`]])), out = { met: {}, seen }; await end('quit'); build = build === process.env.WALK_OLD ? repo : process.env.WALK_OLD
      const from = now(), logged = lineOf().length; let watching = true
      const watch = (async () => { while (watching) { for (const name of places) { const is = `${program(name)} pid ${service(name)}`; if (!seen[name].at(-1).endsWith(is)) seen[name].push(`${Math.round((now() - from) / 1000)} s ${is}`) } await wait(4000) } })()
      const breaking = Promise.all(places.map((name) => breaks(name, plan[name], 0, tags[name]).then((one) => (out.met[name] = one.cuts), (error) => (out.met[name] = error.message))))
      await launch(); await breaking
      for (const name of places) await patiently('the end', () => recorded(name, tags[name]).endings.length > 0, 200).then(() => (out[`${name}EndAfter`] = Math.round((now() - from) / 1000)), () => {})
      await wait(45000); out.programsBeforeSettings = places.map(program); await ui.providers(provider); await wait(60000); await shot(`${label}-settings`)
      watching = false; await watch; for (const name of places) { const r = recorded(name, tags[name]); out[name] = { whole: whole(r), ...r, window: await said(name) } }
      out.log = lineOf().slice(logged).filter((one) => /program|replac|older|agent host/i.test(one)).map((one) => one.slice(0, 260)).slice(0, 20); return out
    })
  }
  if (parts.includes('stuck')) {
    // The older program on the server is truly stuck: it holds its place and answers nothing. a: finished work waits in it; b: the same, but it wakes up again after a while; c: nothing is wrong there.
    await runCase('stuck-older-program', async () => {
      const program = (where) => inside(where, 'cd /home/walk/.brocrew && find . -name server.mjs -maxdepth 3 | xargs sha256sum | cut -c1-12')
      const pidOf = (where) => inside(where, 'for u in $(cd /home/walk/.config/systemd/user; ls brocrew*.service); do runuser -u walk -- env XDG_RUNTIME_DIR=/run/user/$(id -u walk) systemctl --user show -p MainPID --value $u; done')
      const places = ['a', 'b', 'c'], tags = await worked(places); await Promise.all(places.map((name) => done(name, tags[name]))); await wait(1500)
      const out = { stopped: ['a', 'b'].map((where) => `${pidOf(where)} ${inside(where, `kill -STOP ${pidOf(where)} && echo stopped`)}`) }, seen = Object.fromEntries(places.map((name) => [name, [`0 s ${program(name)} pid ${pidOf(name)}`]])); out.seen = seen
      const stoppedB = pidOf('b'); await end('quit'); build = build === process.env.WALK_OLD ? repo : process.env.WALK_OLD; for (const where of places) await set(where, { up: true, cut: null })
      const from = now(); let watching = true; const watch = (async () => { while (watching) { for (const name of places) { const is = `${program(name)} pid ${pidOf(name)}`; if (!seen[name].at(-1).endsWith(is)) seen[name].push(`${Math.round((now() - from) / 1000)} s ${is}`) } await wait(4000) } })()
      await launch(); out.asked = []; let woken = false
      while (now() - from < 420000) {
        await wait(25000); if (!woken && now() - from > 75000) { woken = true; out.bWakes = `${Math.round((now() - from) / 1000)} s ${inside('b', `kill -CONT ${stoppedB} && echo awake`)}` }
        // A person looks now and then: the server's row in Settings, and Check again.
        for (const where of places) { await showServer(where).catch(() => {}); out.asked.push(`${Math.round((now() - from) / 1000)} s ${where} ${await ui.pressWords('Check again', ui.card(provider)).catch(() => 'none')} ${words(await windowOf().locator(row).filter({ hasText: serverLabel(where) }).first().textContent().catch(() => '')).slice(-40)}`) }
        if (places.every((name) => seen[name].length > 1)) break
      }
      await wait(60000); watching = false; await watch; for (const name of places) { const r = recorded(name, tags[name]); out[name] = { whole: whole(r), ...r, window: await said(name) } }
      try { out.log = readFileSync(join(root, provider, 'data', 'logs', 'brocrew.log'), 'utf8').split('\n').filter((one) => /replac|older program|agent host/i.test(one)).map((one) => one.slice(0, 240)).slice(-12) } catch {} await shot('stuck-end'); return out
    })
  }
  if (parts.includes('frozen')) {
    // The program on the server is frozen while its agent works, and nobody presses anything. What does a person see, minute by minute: with BroCrew left open (b), and after it was opened again (a)?
    await runCase('frozen-program-nobody-presses', async () => {
      const pidOf = (where) => inside(where, 'for u in $(cd /home/walk/.config/systemd/user; ls brocrew*.service); do runuser -u walk -- env XDG_RUNTIME_DIR=/run/user/$(id -u walk) systemctl --user show -p MainPID --value $u; done')
      const tags = {}, out = { open: [], reopened: [] }; round += 1
      const rowSays = async (where) => { await showServer(where).catch(() => {}); await ui.wait(700); const line = await windowOf().evaluate((q) => [...document.querySelectorAll(q)].filter((e) => e.offsetParent).map((e) => e.innerText.replace(/\s+/g, ' ').slice(0, 200)), ui.card(provider) + '[data-cy="server-line"]'); return { row: words(await windowOf().locator(row).filter({ hasText: serverLabel(where) }).first().textContent().catch(() => '')).slice(-60), line } }
      const look = async (name, list, from, settings) => { const one = { s: Math.round((now() - from) / 1000) }; if (settings) one.settings = await rowSays(whereOf[name]); else { const w = await said(name); one.header = w.header.slice(-80); one.end = w.end.slice(-90); one.box = (await windowOf().locator(byId('composer-band')).first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 120) } list.push(one) }
      for (const name of ['a', 'b']) { tags[name] = `${provider}-frozen-${name}`; await send(name, scripted(tags[name], [held(tags[name], 1), ...some(1, 6, 1), `say ${finalFor(tags[name])}`].join(' ;; '))); await patiently('gate', () => inside(name, `ls /tmp/w1-${tags[name]}`).startsWith('/tmp'), 60) }
      const pids = { a: pidOf('a'), b: pidOf('b') }; inside('b', `kill -STOP ${pids.b}`); go('b', tags.b); let from = now(); for (const at of [10, 60, 150, 300]) { await wait(Math.max(0, at * 1000 - (now() - from))); await look('b', out.open, from, false); if (at === 60) await shot('frozen-open') }
      await look('b', out.open, from, true); await wait(45000); await look('b', out.open, from, true); await shot('frozen-open-settings')
      inside('a', `kill -STOP ${pids.a}`); go('a', tags.a); await end('quit'); await launch(); from = now(); for (const at of [5, 40, 70, 150]) { await wait(Math.max(0, at * 1000 - (now() - from))); await look('a', out.reopened, from, false); if (at === 70) await shot('frozen-reopened') }
      await look('a', out.reopened, from, true); for (let i = 0; i < 4; i++) { await wait(15000); out.reopened.push({ s: Math.round((now() - from) / 1000), row: (await windowOf().locator(row).filter({ hasText: serverLabel('a') }).first().textContent().catch(() => '')).replace(/\s+/g, ' ').slice(-60), line: await windowOf().evaluate((q) => [...document.querySelectorAll(q)].filter((e) => e.offsetParent).map((e) => e.innerText.slice(0, 200)), ui.card(provider) + '[data-cy="server-line"]') }) } await shot('frozen-reopened-settings')
      for (const name of ['a', 'b']) inside(name, `kill -CONT ${pids[name]}`); await wait(60000); for (const name of ['a', 'b']) { const r = recorded(name, tags[name], 6); out[`${name}Awake`] = { whole: whole(r), missing: r.results.missing, endings: r.endings } } return out
    })
  }
  if (parts.includes('large')) {
    // So much waits there that taking it in needs more than 30 s, and the server's program is replaced meanwhile.
    await runCase('update-large', async () => {
      const places = ['a', 'b', 'c'], steps = 12, long = { a: 2500, b: 2500, c: 2500 }, out = {}, program = (where) => inside(where, 'cd /home/walk/.brocrew && find . -name server.mjs -maxdepth 3 | xargs sha256sum | cut -c1-12')
      round += 1; const tags = {}
      for (const name of places) { const tag = (tags[name] = `${provider}-large-${name}`); await send(name, scripted(tag, [held(tag, 1), ...Array.from({ length: steps }, (_, i) => `tell ${long[name]} big-${pad(i + 1)} echo out-${pad(i + 1)}; echo end-${pad(i + 1)}`), `say ${finalFor(tag)}`].join(' ;; '))) }
      for (const name of places) await patiently('gate', () => inside(name, `ls /tmp/w1-${tags[name]}`).startsWith('/tmp'), 60)
      for (const where of places) await set(where, { up: false, cut: null, drop: 'noticed' }); await wait(1000); for (const name of places) go(name, tags[name]); await Promise.all(places.map((name) => done(name, tags[name]))); await wait(3000)
      out.before = places.map(program); await end('quit'); if (process.env.WALK_OLD) build = build === process.env.WALK_OLD ? repo : process.env.WALK_OLD
      const known = Object.fromEntries(await Promise.all(places.map(async (where) => [where, new Set((await line(where)).conns.map((one) => one.id))]))), from = now()
      await set('a', { up: true, rate: 625000, delay: 20, cut: null }); await set('b', { up: true, rate: 400000, delay: 20, cut: null }); await set('c', { up: true, rate: 0, delay: 0, cut: null }); await launch()
      for (const name of places) await patiently('the end', () => recorded(name, tags[name], steps).endings.length > 0, 260).then(() => (out[`${name}EndAfter`] = Math.round((now() - from) / 1000)), () => {}); await wait(60000)
      for (const name of places) { const r = recorded(name, tags[name], steps), texts = rows(name).filter((one) => one.type === 'assistant_message').map((one) => /big-(\d{4})-begin/.exec(one.payload)?.[1] && `${/big-(\d{4})-begin/.exec(one.payload)[1]}${/big-\d{4}-over/.test(one.payload) ? '' : ' cut short'}`).filter(Boolean); out[name] = { whole: whole(r), ...r, longTexts: texts.length, longTextsDifferent: new Set(texts).size, window: await said(name).catch((error) => ({ header: '', end: String(error.message).slice(0, 100) })) } }
      for (const where of places) out[`${where}Line`] = (await line(where)).conns.filter((one) => !known[where].has(one.id) && one.down > 100000).map((one) => ({ bytes: one.down, from: Math.round((one.opened - from) / 1000), to: one.over && Math.round((one.over - from) / 1000) }))
      out.after = places.map(program); for (const where of places) await set(where, { rate: 0, delay: 0 }); return out
    })
  }
  if (parts.includes('night')) {
    // An ordinary night: how large it is, and how long the moment is on three lines.
    for (const [name, rate, delay] of [['a', 625000, 25], ['b', 2500000, 20], ['c', 12500000, 10]]) await set(name, { rate, delay })
    await runCase('night', async () => {
      const places = ['a', 'b', 'c'], steps = 240, tags = await worked(places, { steps: some(1, steps, 2) }); await Promise.all(places.map((name) => patiently('done', () => stages(tags[name], name).includes('answer'), 900))); await wait(1500)
      const out = {}; for (const [name, rate, delay] of [['a', 625000, 25], ['b', 2500000, 20], ['c', 12500000, 10]]) { await set(name, { up: true, rate, delay, cut: null }); await patiently('the end', () => recorded(name, tags[name], steps).endings.length > 0, 200).catch(() => {}); await wait(2000); const burst = (await line(name)).conns.at(-1).bursts.sort((x, y) => y.bytes - x.bytes)[0], r = recorded(name, tags[name], steps); out[name] = { rate, delay, bytes: burst?.bytes, ms: burst && burst.to - burst.from, whole: whole(r), ...r } }
      return out
    })
  }
} catch (error) {
  results.setupError = cleanText(error.stack); if (ui.page && !ui.page.isClosed()) await shot('00-setup-issue')
} finally {
  results.log = appLog(); results.relay = await relay('/state').catch(() => null); write('results.json', results); if (app) await app.close().catch(() => {})
}
console.log(JSON.stringify({ provider, took: results.took, setupError: results.setupError }))
if (results.setupError || Object.values(results.cases).some((one) => one?.error)) process.exitCode = 1
