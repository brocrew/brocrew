// Three workspaces move onto one plugin setup while plugin updates wait. Made-up data only.
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const R = '/Users/runner/l', H = R + '/h'
const BASE = H + '/Library/Application Support/@brobot2'
const BIN = R + '/BroCrew.app/Contents/MacOS/BroCrew'
const HERE = path.dirname(new URL(import.meta.url).pathname)
const OUT = path.resolve('out'), PX = R + '/proxy'
for (const d of [OUT, OUT + '/shots', PX]) fs.mkdirSync(d, { recursive: true })
const WS = {
  default: { n: 'default', dir: BASE + '/desktop', port: 9461 },
  second: { n: 'second', dir: H + '/w-second', port: 9462, slot: 's2' },
  third: { n: 'third', dir: H + '/w-third', port: 9463, slot: 's3' },
}
const all = Object.values(WS)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const T0 = Date.now()
const say = (s) => { const line = `${new Date().toISOString().slice(11, 19)} ${s}`; console.log(line.slice(0, 160)); fs.appendFileSync(OUT + '/run.log', line + '\n') }
const sh = (c, a, o) => execFileSync(c, a, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...o })

// ---- proxy and lane
function certs() {
  const o = (a) => sh('openssl', a, { cwd: PX })
  o(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3', '-subj', '/CN=test-ca', '-keyout', 'ca.key', '-out', 'ca.crt'])
  o(['req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=test-leaf', '-keyout', 'leaf.key', '-out', 'leaf.csr'])
  fs.writeFileSync(PX + '/ext', 'subjectAltName=DNS:raw.githubusercontent.com,DNS:api.elevenlabs.io\nextendedKeyUsage=serverAuth\n')
  o(['x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '3', '-extfile', 'ext', '-out', 'leaf.crt'])
}
const REVS = { old: 'd296488b1', mid: '7c8c26305', new: null }
let shown = {}
async function list(which) {
  for (const [file, over] of [['catalogue.json', 'override-v1.json'], ['catalogue-v2.json', 'override-v2.json']]) {
    fs.rmSync(`${PX}/${over}`, { force: true })
    const url = `https://raw.githubusercontent.com/brocrew/brocrew/${REVS[which] ?? 'main'}/plugins/${file}`
    const r = await fetch(url)
    const t = await r.text()
    if (REVS[which]) fs.writeFileSync(`${PX}/${over}`, t)
    if (file === 'catalogue-v2.json') shown[which] = Object.fromEntries(JSON.parse(t).entries.map((e) => [e.name, e.version]))
  }
  say(`plugin list now "${which}": ${JSON.stringify(shown[which])}`)
}
const P = 'http://127.0.0.1:19461'
const env = { HOME: H, CFFIXED_USER_HOME: H, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: process.env.TMPDIR, HTTPS_PROXY: P, https_proxy: P, HTTP_PROXY: P, http_proxy: P, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', NODE_USE_ENV_PROXY: '1', NODE_EXTRA_CA_CERTS: PX + '/ca.crt' }

// ---- processes
const ps = () => sh('ps', ['-axo', 'pid=,command=']).split('\n').map((l) => { const m = /^\s*(\d+) (.*)$/.exec(l); return m && { pid: Number(m[1]), cmd: m[2] } }).filter(Boolean)
const apps = () => ps().filter((p) => p.cmd.startsWith(BIN + ' ') || p.cmd === BIN)
const services = () => ps().filter((p) => p.cmd.includes(R) && p.cmd.includes('/supervisor-entries/') && /entry\.cjs/.test(p.cmd))
const chromes = () => ps().filter((p) => p.cmd.includes('Google Chrome') && p.cmd.includes(H) && !p.cmd.includes('--type='))
function start(w, { plain = false, inspect = false } = {}) {
  const fd = fs.openSync(`${OUT}/stdout-${w.n}.log`, 'a')
  const args = [`--remote-debugging-port=${w.port}`, '--use-mock-keychain', '--proxy-server=127.0.0.1:19461', '--proxy-bypass-list=<local>;127.0.0.1']
  if (!plain) args.push(`--user-data-dir=${w.dir}`)
  if (inspect) args.push('--inspect=127.0.0.1:9229')
  const child = spawn(BIN, args, { env, detached: true, stdio: ['ignore', fd, fd] })
  child.unref(); fs.closeSync(fd)
}
async function quitAll() {
  for (const p of apps()) { try { process.kill(p.pid, 'SIGTERM') } catch {} }
  const t = Date.now()
  while (apps().length && Date.now() - t < 40000) await sleep(300)
  if (apps().length) { say(`APP STILL RUNNING after 40 s: ${apps().length}; killing`); for (const p of apps()) process.kill(p.pid, 'SIGKILL') }
  while (services().length && Date.now() - t < 90000) await sleep(300)
  const left = services().length
  say(`quit: apps gone, plugin services left ${left}, after ${((Date.now() - t) / 1000).toFixed(1)} s`)
  return left
}
function closeChromes() { const c = chromes(); for (const p of c) { try { process.kill(p.pid, 'SIGTERM') } catch {} } return c.length }

// ---- window access
async function sock(url) { const ws = new WebSocket(url); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('socket')) }); return ws }
async function call(port, pick, method, params, ms) {
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) })).json()
  const page = pages.filter(pick).at(-1)
  if (!page) throw new Error('no page')
  const ws = await sock(page.webSocketDebuggerUrl)
  try {
    return await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('cdp timeout')), ms)
      ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id === 1) { clearTimeout(t); res(m.result) } }
      ws.send(JSON.stringify({ id: 1, method, params }))
    })
  } finally { ws.close() }
}
const appPage = (p) => p.type === 'page' && p.url.startsWith('file:')
const pluginPage = (p) => p.url.startsWith('brocrew-plugin:')
async function js(w, expression, ms = 60000, pick = appPage) {
  const v = await call(w.port, pick, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, ms)
  if (v.exceptionDetails) throw new Error(v.exceptionDetails.exception?.description ?? 'eval failed')
  return v.result?.value
}
async function shot(w, name, pick = appPage) {
  try { const s = await call(w.port, pick, 'Page.captureScreenshot', { format: 'png' }, 10000); fs.writeFileSync(`${OUT}/shots/${name}.png`, Buffer.from(s.data, 'base64')) } catch (e) { say(`shot ${name}: ${e.message}`) }
}
async function waitPage(w, ms = 90000) { const t = Date.now(); while (Date.now() - t < ms) { try { if (await js(w, '!!(window.api && document.querySelector("button"))', 3000)) return } catch {} await sleep(150) } throw new Error(`${w.n}: no window`) }

// ---- Settings, as a person uses it
const lib = `const w=(ms)=>new Promise(r=>setTimeout(r,ms)); const btn=(t,root=document)=>[...root.querySelectorAll("button")].find(x=>x.innerText.trim()===t||x.getAttribute("aria-label")===t); const panel=()=>document.querySelector("[role=tabpanel]"); const card=(n)=>{const h=[...panel().querySelectorAll("*")].find(e=>e.childElementCount===0&&e.textContent.trim()===n); let c=h; while(c && !c.querySelector("button")) c=c.parentElement; return c}; const flat=(e=document.body)=>e.innerText.split(String.fromCharCode(10)).filter(Boolean).join(" | ");`
const run = (w, body, ms, pick) => js(w, `(async()=>{${lib} ${body}})()`, ms, pick)
const onPlugins = '!!document.querySelector("[role=tabpanel] input[placeholder=\\"Search plugins\\"]")'
const openPlugins = (w) => run(w, `for(let i=0;i<100;i++){ if(${onPlugins}) return true; const tab=[...document.querySelectorAll("[role=tab]")].find(t=>t.innerText==="Plugins"); if(tab) tab.click(); else if(!btn("Settings")) btn("Expand the menu")?.click(); else btn("Settings").click(); await w(200)} return false`)
const NAMES = ['Chrome', 'WhatsApp', 'Google', 'ElevenLabs']
async function cards(w) {
  const t = await js(w, `${onPlugins} ? document.querySelector("[role=tabpanel]").innerText : ""`, 4000)
  if (!t) return null
  const lines = t.split('\n').map((l) => l.trim()).filter((l) => l && !/^Lets agents /.test(l))
  const out = {}
  for (let i = 0; i < lines.length; i++) if (NAMES.includes(lines[i])) {
    let j = i + 1; const rest = []
    while (j < lines.length && !NAMES.includes(lines[j])) rest.push(lines[j++])
    out[lines[i]] = rest.join(' / ')
  }
  return out
}
async function install(w, name) {
  const n = JSON.stringify(name)
  return run(w, `for(let i=0;i<60 && !(panel() && card(${n}) && btn("Install",card(${n})));i++) await w(500); btn("Install",card(${n})).click(); for(let i=0;i<120;i++){await w(1000); const c=card(${n}); if(c && !/Downloading/.test(c.innerText) && btn("Install",c)) break} btn("Install",card(${n})).click(); for(let i=0;i<150;i++){await w(1000); if(btn("Done")) break} btn("Done").click(); await w(2500); return flat(card(${n}))`, 400000)
}
// Watch one workspace's Plugins page until each expected plugin shows Running at its version.
async function watch(w, label, want, t0, limit = 150000) {
  await waitPage(w)
  const at = () => Math.round((Date.now() - t0) / 100) / 10
  const window_ = at()
  await openPlugins(w)
  const done = {}, seen = [], last = {}
  let tryAgain = false, shots = 0, over = null, changed = Date.now()
  while (Date.now() - t0 < limit) {
    let c = null
    try { c = await cards(w) } catch {}
    if (!c) { try { await openPlugins(w) } catch {} await sleep(300); continue }
    for (const [name, text] of Object.entries(c)) {
      if (last[name] !== text) { seen.push([at(), name, text]); last[name] = text; changed = Date.now() }
      if (/Try again/.test(text)) { tryAgain = true; if (shots++ < 3) await shot(w, `${label}-trouble-${shots}`) }
    }
    for (const [name, v] of Object.entries(want)) if (done[name] === undefined && c[name]?.startsWith(`Running · ${v}`)) done[name] = at()
    if (Object.keys(want).every((n) => done[n] !== undefined)) { over ??= Date.now(); if (Date.now() - over > 4000) break }
    if (Object.keys(want).every((n) => c[n]?.startsWith('Running')) && Date.now() - changed > 30000) break
    await sleep(250)
  }
  const final = (await cards(w).catch(() => null)) ?? {}
  const installed = Object.entries(final).filter(([, t]) => !/^Available/.test(t))
  const bad = Object.entries(want).filter(([n, v]) => !final[n]?.startsWith(`Running · ${v}`)).map(([n]) => n)
  await shot(w, `${label}`)
  say(`${label}: window ${window_} s; Running at wanted version after (s) ${JSON.stringify(done)}; ${bad.length ? 'NOT OK: ' + bad.join(',') : 'all ok'}; Try again seen: ${tryAgain}`)
  say(`${label}: final ${installed.map(([n, t]) => `${n}=${t.replace(/ \/ Configure \/ Uninstall/, '')}`).join('; ')}`)
  for (const [t, n, s] of seen) fs.appendFileSync(OUT + '/screens.log', `${label} +${t}s ${n}: ${s}\n`)
  const interim = seen.filter(([, , s]) => !/^(Running|Available)/.test(s)).map(([t, n, s]) => `+${t}s ${n} ${s.slice(0, 90)}`)
  if (interim.length) say(`${label}: states on the way: ${interim.slice(0, 12).join(' || ')}`)
  return { done, bad, tryAgain, final }
}

// ---- Configure pages
async function configure(w, name) {
  await openPlugins(w)
  await run(w, `btn("Configure",card(${JSON.stringify(name)})).click(); return 1`)
  for (let i = 0; i < 60; i++) { try { if ((await js(w, 'document.body.innerText.length', 3000, pluginPage)) > 40) break } catch {} await sleep(300) }
  await sleep(3000)
}
const inPlugin = (w, body) => run(w, body, 60000, pluginPage)
const doneConfigure = async (w) => { await run(w, 'btn("Done")?.click(); await w(2500); return 1') }
const switches = 'const sw=()=>[...document.querySelectorAll("[role=switch]")]; const state=()=>JSON.stringify(sw().map(e=>e.getAttribute("aria-checked")));'
async function look(w, label) {
  for (const name of ['WhatsApp', 'ElevenLabs', 'Chrome']) {
    try {
      await configure(w, name)
      const t = await inPlugin(w, `${switches} return flat() + " || read=" + (document.querySelector("#read")?.checked) + " switches=" + state()`)
      say(`${label} ${name} page: ${t.replace(/ \| Key permissions.*Agent\tVoice\tSpeed\tAction \|/, ' …voices:').replace(/ \| Try a voice.*\|\|/, ' ||').replace(/Agents can read all your chats.*Refresh \|/, '…').slice(0, 420)}`)
      await shot(w, `${label}-${name}`, pluginPage)
      await doneConfigure(w)
    } catch (e) { say(`${label} ${name} page: ERROR ${e.message.slice(0, 200)}`); await doneConfigure(w).catch(() => {}) }
  }
}

// ---- files
const read = (p) => fs.readFileSync(p, 'utf8')
const exists = (p) => fs.existsSync(p)
const wa = (root) => `${BASE}/${root}/host/data/whatsapp/settings.json`
const gid = (n) => `12036300000000000${n}@g.us`
const idOf = (w) => sh('python3', [HERE + '/ids.py', w.dir]).trim()
function writeSettings(p, o) { fs.writeFileSync(p, JSON.stringify(o) + '\n', { mode: 0o600 }) }
const groupsLine = () => { const s = JSON.parse(read(wa('plugins'))); return `top read=${s.read} writable=${JSON.stringify(s.writable.map((g) => g.slice(-6, -5)))} entries=${JSON.stringify(Object.entries(s.workspaces ?? {}).map(([k, v]) => [k.slice(0, 8), v.read, v.writable.map((g) => g.slice(-6, -5)).join('')]))} subscriptions=${(s.subscriptions ?? []).length}` }
const downloads = () => (read(PX + '/proxy.log').match(/TUNNEL release-assets|TUNNEL objects\.github/g) ?? []).length

// Open Default with a newer list: the app downloads in the background and installs nothing while running.
async function makeUpdatesWait(which, names, label, plain) {
  await list(which)
  const before = downloads()
  start(WS.default, { plain })
  const t0 = Date.now()
  await waitPage(WS.default); await sleep(5000)
  const title = await js(WS.default, 'document.title')
  say(`${label}: opened, window title "${title}"`)
  await openPlugins(WS.default)
  let c = null
  while (Date.now() - t0 < 120000) {
    c = await cards(WS.default).catch(() => null)
    if (c && names.every((n) => c[n]?.includes(`Update to ${shown[which][n]}`))) break
    await sleep(1000)
  }
  await sleep(20000)
  c = (await cards(WS.default)) ?? {}
  say(`${label}: updates waiting: ${names.map((n) => `${n}=${c[n]?.split(' / ').slice(0, 2).join(' ')}`).join('; ')}; new archive downloads ${downloads() - before}`)
  await shot(WS.default, label)
  return title
}

function snapshot(dir) {
  const items = ['plugin-root-pins.json', 'plugins', 'plugins-s2', 'plugins-s3', WS.second.dir + '/plugin-root.json', WS.third.dir + '/plugin-root.json']
  for (const r of ['plugins', 'plugins-s2', 'plugins-s3']) items.push(`${r}/host/data/whatsapp/settings.json`, `${r}/host/data/chrome/profiles.json`)
  items.push('shared/chrome/registry.json', 'shared/chrome/profiles')
  if (exists(BASE + '/shared/chrome/profiles')) for (const p of fs.readdirSync(BASE + '/shared/chrome/profiles')) items.push('shared/chrome/profiles/' + p)
  const lines = items.map((i) => { const p = i.startsWith('/') ? i : `${BASE}/${i}`; if (!exists(p)) return `${i} | absent`; const s = fs.lstatSync(p); return `${i} | ${s.isDirectory() ? 'directory' : s.isSymbolicLink() ? 'SYMLINK' : s.size + ' bytes, links ' + s.nlink}` })
  fs.writeFileSync(dir + '/snapshot.txt', lines.join('\n') + '\n', { mode: 0o600 })
  fs.writeFileSync(OUT + '/snapshot.txt', lines.join('\n') + '\n')
  return lines.filter((l) => l.endsWith('absent'))
}

// Open the second and third workspace from Default's switcher, as the file says. A test-only hook
// in Default's main process adds a debugging port to the window it starts; nothing else changes.
async function hookSwitcher() {
  const [target] = await (await fetch('http://127.0.0.1:9229/json/list')).json()
  const ws = await sock(target.webSocketDebuggerUrl)
  const expression = `(()=>{const cp=require('node:child_process'); const o=cp.spawn; cp.spawn=function(c,a,opt){ if(Array.isArray(a)){ const s=a.join(' '); if(s.includes('--user-data-dir=')){ const port=s.includes('w-second')?9462:s.includes('w-third')?9463:0; if(port) a=[...a,'--remote-debugging-port='+port] } } return o.call(this,c,a,opt) }; require('node:module').syncBuiltinESMExports(); return 'hooked'})()`
  const out = await new Promise((res) => { ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id === 1) res(m.result) }; ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, returnByValue: true } })) })
  ws.close()
  say(`switcher hook: ${out.result?.value ?? JSON.stringify(out).slice(0, 200)}`)
}
async function switchTo(w) {
  const t = await run(WS.default, `const b=[...document.querySelectorAll("button")].find(x=>/choose a workspace/.test(x.getAttribute("aria-label")||"")); if(!document.querySelector('[data-cy="workspaces-list"]')) b.click(); await w(1500); const row=document.querySelector('[data-workspace-path=${JSON.stringify(w.dir)}]'); if(!row) return "NO ROW: "+flat().slice(0,400); if(row.getAttribute("aria-expanded")!=="true") row.click(); await w(800); const open=document.querySelector('[data-cy="workspace-open-selected"]'); if(!open) return "NO OPEN BUTTON: "+flat().slice(0,400); open.click(); await w(2000); return "row then Open; said: "+(document.querySelector('[data-cy="workspaces-said"]')?.innerText??"nothing")`)
  say(`switcher -> ${w.n}: ${t.slice(0, 300)}`)
  return !t.startsWith('NO ')
}

// Updates still offered after the first opening: press one in Default, then reopen for the rest.
async function leftovers(label, want) {
  const d = WS.default
  await openPlugins(d)
  const c = (await cards(d)) ?? {}
  const left = Object.keys(want).filter((n) => /Update to/.test(c[n] ?? ''))
  say(`${label}: updates still offered after the first opening: ${left.join(', ') || 'none'}`)
  if (!left.length) return
  const name = left[0]
  const t = Date.now()
  await run(d, `btn("Update to ${want[name]}",card(${JSON.stringify(name)})).click(); await w(2000); [...document.querySelectorAll("button")].find(b=>b.innerText.trim()==="Update" && b.offsetParent)?.click(); await w(1000); return 1`)
  for (const w of Object.values(WS)) await watch(w, `${label}-pressed-${w.n}`, { [name]: want[name] }, t, 40000)
  say(`${label}: pressed Update to for ${name} in default with all three open; services ${services().length}; entries: ${groupsLine()}`)
  for (let round = 2; round <= 4; round++) {
    const now = (await cards(d).catch(() => null)) ?? {}
    if (!Object.keys(want).some((n) => /Update to/.test(now[n] ?? ''))) break
    await quitAll()
    const t1 = Date.now()
    start(d, { plain: true })
    await watch(d, `${label}-start${round}-default`, want, t1, 90000)
    for (const w of [WS.second, WS.third]) { const t2 = Date.now(); start(w); await watch(w, `${label}-start${round}-${w.n}`, want, t2, 60000) }
  }
}

async function setup() {
  const { default: d, second: s, third: t } = WS
  for (const w of all) fs.mkdirSync(w.dir, { recursive: true })
  fs.mkdirSync(H + '/Library/Keychains', { recursive: true }); fs.mkdirSync(H + '/Library/Preferences', { recursive: true })
  // A keychain of the lane's own for Chrome, so no dialog waits for anyone.
  const kc = H + '/Library/Keychains/lane.keychain-db', k = { env: { HOME: H, PATH: env.PATH } }
  for (const args of [['create-keychain', '-p', 'throwaway', kc], ['set-keychain-settings', kc], ['list-keychains', '-d', 'user', '-s', kc], ['default-keychain', '-d', 'user', '-s', kc], ['unlock-keychain', '-p', 'throwaway', kc]]) {
    try { sh('security', args, k) } catch (e) { say(`lane keychain ${args[0]}: ${String(e.stderr).trim()}`) }
  }
  fs.mkdirSync(BASE + '/desktop', { recursive: true })
  writeSettings(BASE + '/plugin-root-pins.json', { format: 1, selections: [{ workspace: s.dir, slot: s.slot }, { workspace: t.dir, slot: t.slot }] })
  for (const w of [s, t]) writeSettings(w.dir + '/plugin-root.json', { format: 1, slot: w.slot })
  certs()
  await list('old')
  const proxy = spawn(process.execPath, [HERE + '/proxy.mjs', PX], { detached: true, stdio: 'ignore' }); proxy.unref()
  await sleep(1500)
  const plan = [[d, ['Chrome', 'WhatsApp', 'ElevenLabs'], 'default-web'], [s, ['Chrome', 'WhatsApp', 'Google'], 'two-mail'], [t, ['Chrome', 'WhatsApp'], 'three-admin']]
  for (const [w, names, profile] of plan) {
    start(w); await waitPage(w); await sleep(10000)
    await openPlugins(w); await sleep(4000)
    for (const n of names) say(`setup ${w.n} installed ${await install(w, n)}`)
    await configure(w, 'Chrome')
    await inPlugin(w, `const i=document.querySelector("#name"); i.focus(); document.execCommand("insertText",false,${JSON.stringify(profile)}); btn("Create profile").click(); await w(8000); return flat()`).then((x) => say(`setup ${w.n} chrome: ${x.slice(0, 200)}`))
    await doneConfigure(w)
    if (w === d) {
      await configure(w, 'ElevenLabs')
      await inPlugin(w, 'const i=document.querySelector("#key"); i.focus(); document.execCommand("insertText",false,"made-up-elevenlabs-key-not-real"); btn("Save key").click(); await w(6000); return flat()').then((x) => say(`setup elevenlabs key saved: ${/Saved/.test(x)}`))
      await doneConfigure(w)
    }
    await quitAll()
  }
  // Made-up WhatsApp choices. Third keeps its own entry under its ID, as newer versions write it.
  const ids = { d: idOf(d), s: idOf(s), t: idOf(t) }
  const sub = (i, ws, n) => ({ id: `made-up-sub-${i}`, workspace: ws, conversation: `made-up-conversation-${i}`, label: `made-up watch ${i}`, group: gid(n), cursor: 5 })
  writeSettings(wa('plugins'), { read: true, prefix: true, writable: [gid(1)], subscriptions: [sub(1, ids.d, 1)] })
  writeSettings(wa('plugins-s2'), { read: false, prefix: true, writable: [gid(2), gid(4)], subscriptions: [sub(2, ids.s, 2)] })
  writeSettings(wa('plugins-s3'), { read: true, prefix: true, writable: [gid(9)], workspaces: { [ids.t]: { read: true, writable: [gid(3), gid(5)] } }, subscriptions: [sub(3, ids.t, 3)] })
  writeSettings(`${BASE}/plugins/host/data/elevenlabs/voices.json`, { choices: { brobot: { voiceId: 'madeUpVoiceAlpha0001', name: 'BroBot', speed: 1.1 } }, intro: { enabled: false, template: '{agent-name} is talking' } })
  say(`planted: default writable [1]; second (top level) [2,4] read off; third (own entry) [3,5] read on, its top level [9]`)
  return ids
}

async function main() {
  const { default: d, second: s, third: t } = WS
  say(`machine: macOS ${sh('sw_vers', ['-productVersion']).trim()}, ${sh('sysctl', ['-n', 'hw.ncpu']).trim()} cores; app ${sh('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', R + '/BroCrew.app/Contents/Info.plist']).trim()}`)
  const ids = await setup()
  const kept = () => groupsLine()

  say('=== Before changing files (steps 1-4), update in step 2 left out ===')
  start(d); await waitPage(d); await sleep(8000); await openPlugins(d)
  await watch(d, 'step2-default', { WhatsApp: shown.old.WhatsApp }, Date.now())
  await configure(d, 'WhatsApp')
  say(`step3 Refresh under Groups: ${await inPlugin(d, 'btn("Refresh").click(); await w(8000); return flat().replace(/Agents can read all your chats.*Groups \\|/,"…")')}`)
  await doneConfigure(d)
  await look(d, 'step4-default')
  await quitAll()

  say('=== Step 5: a newer list arrives while Default is open (updates download, not installed); Default opened last ===')
  await makeUpdatesWait('mid', ['Chrome', 'WhatsApp', 'ElevenLabs'], 'step5', true)
  say(`step5 Default directory on hover: ${await run(d, `[...document.querySelectorAll("button")].find(x=>/choose a workspace/.test(x.getAttribute("aria-label")||"")).click(); await w(1500); return [...document.querySelectorAll("[title]")].map(e=>e.title).filter(t=>t.startsWith("/")).join(" , ")`)}`)
  closeChromes(); await quitAll()
  say(`open files left in the three roots and shared profiles: ${lsofCount()}`)

  say('=== Save the before-state ===')
  process.umask(0o077)
  const backup = BASE + '/backup-unpin'
  fs.mkdirSync(backup, { mode: 0o700 })
  say(`absent paths noted: ${snapshot(backup).join('; ')}`)
  const pins = JSON.parse(read(BASE + '/plugin-root-pins.json'))
  say(`pins: ${pins.selections.map((e) => e.slot).join(',')}; markers: ${[s, t].map((w) => read(w.dir + '/plugin-root.json').trim()).join(' ')}; default marker: ${exists(d.dir + '/plugin-root.json')}`)
  say(`shared chrome profiles: ${fs.readdirSync(BASE + '/shared/chrome/profiles').length}; local chrome profile entries: ${['plugins', 'plugins-s2', 'plugins-s3'].map((r) => fs.readdirSync(`${BASE}/${r}/host/data/chrome/profiles`).length).join(',')}`)
  fs.copyFileSync(BASE + '/plugin-root-pins.json', backup + '/plugin-root-pins.json'); fs.copyFileSync(wa('plugins'), backup + '/default-whatsapp-settings.json')
  fs.writeFileSync(backup + '/markers.txt', `${s.slot} -> ${s.dir}\n${t.slot} -> ${t.dir}\n`)

  say('=== Make the switch ===')
  say(`IDs distinct: ${new Set([ids.d, ids.s, ids.t]).size === 3}`)
  for (const [root, id] of [['plugins-s2', ids.s], ['plugins-s3', ids.t]]) say(`carry ${root}: ${sh('python3', [HERE + '/carry.py', wa('plugins'), wa(root), id]).trim()}`)
  const before = JSON.parse(read(backup + '/default-whatsapp-settings.json')), after = JSON.parse(read(wa('plugins')))
  const { workspaces: _a, ...restA } = after, { workspaces: _b, ...restB } = before
  say(`readback: ${kept()}; rest of the file as in the backup: ${JSON.stringify(restA) === JSON.stringify(restB)}; mode ${(fs.statSync(wa('plugins')).mode & 0o777).toString(8)}`)
  writeSettings(BASE + '/plugin-root-pins.json.new', { format: 1, selections: pins.selections.filter((e) => ![s.slot, t.slot].includes(e.slot)) })
  for (const w of [s, t]) fs.renameSync(w.dir + '/plugin-root.json', w.dir + '/plugin-root.json.before-unpin')
  fs.renameSync(BASE + '/plugin-root-pins.json.new', BASE + '/plugin-root-pins.json')
  say(`pins now ${read(BASE + '/plugin-root-pins.json').trim()}; markers active ${[s, t].map((w) => exists(w.dir + '/plugin-root.json'))}; roots present ${['plugins', 'plugins-s2', 'plugins-s3'].map((r) => exists(`${BASE}/${r}`))}`)
  process.umask(0o022)

  say('=== A: open Default, then second and third from the switcher ===')
  const want = { Chrome: shown.mid.Chrome, WhatsApp: shown.mid.WhatsApp, ElevenLabs: shown.mid.ElevenLabs }
  let t0 = Date.now()
  start(d, { plain: true, inspect: true })
  await waitPage(d)
  say(`A: plain open showed "${await js(d, 'document.title')}"`)
  await hookSwitcher()
  const a = { default: await watch(d, 'A-default', want, t0) }
  for (const w of [s, t]) {
    t0 = Date.now()
    if (!(await switchTo(w))) { say(`A: switcher row missing, starting ${w.n} directly`); start(w) }
    a[w.n] = await watch(w, `A-${w.n}`, want, t0)
    say(`A: plugin services running after ${w.n}: ${services().length}`)
  }
  for (const w of all) { const r = await watch(w, `A-${w.n}-again`, want, Date.now(), 20000); a[w.n].again = r.bad }
  say(`A: entries in Default WhatsApp settings: ${kept()}`)
  for (const w of all) await look(w, `A-${w.n}`)
  say(`A: entries after opening the pages: ${kept()}`)
  await leftovers('A', want)

  say('=== Table: Chrome profiles on the shared setup, Google install ===')
  for (const [w, i] of [[s, 1], [t, 2]]) {
    try {
      await configure(w, 'Chrome')
      say(`table ${w.n} chrome: ${await inPlugin(w, `${switches} sw()[${i}].click(); await w(3000); [...document.querySelectorAll("button")].filter(b=>b.innerText.trim()==="Open window")[${i}].click(); await w(10000); return state()+" "+flat()`)}`)
      await doneConfigure(w)
    } catch (e) { say(`table ${w.n} chrome: ERROR ${e.message.slice(0, 200)}`) }
  }
  say(`chrome windows from the lane profiles: ${chromes().length}`)
  await openPlugins(s); say(`table Google installed from second: ${await install(s, 'Google')}`)
  for (const w of all) await watch(w, `A-google-${w.n}`, { ...want, Google: shown.mid.Google }, Date.now(), 30000)
  say(`plugin services running: ${services().length}; closed lane Chrome: ${closeChromes()}`)
  await quitAll()

  say('=== B: updates waiting again, then all three at once ===')
  await makeUpdatesWait('new', NAMES, 'B-waiting', false)
  await quitAll()
  const wantB = { ...shown.new }
  t0 = Date.now()
  for (const w of all) start(w)
  const b = Object.fromEntries(await Promise.all(all.map(async (w) => [w.n, await watch(w, `B-${w.n}`, wantB, t0)])))
  say(`B: plugin services running: ${services().length}; app processes: ${apps().length}`)
  for (const w of all) await watch(w, `B-${w.n}-again`, wantB, Date.now(), 20000)
  say(`B: entries in Default WhatsApp settings: ${kept()}`)
  for (const w of all) await look(w, `B-${w.n}`)
  say(`B: entries after opening the pages: ${kept()}`)
  for (let round = 2; round <= 5; round++) {
    const c = (await cards(d).catch(() => null)) ?? {}
    if (!NAMES.some((n) => /Update to/.test(c[n] ?? ''))) break
    await quitAll()
    const t1 = Date.now()
    for (const w of all) start(w)
    await Promise.all(all.map((w) => watch(w, `B-start${round}-${w.n}`, wantB, t1, 90000)))
    say(`B start ${round}: plugin services running: ${services().length}; entries: ${kept()}`)
  }
  await quitAll()

  say('=== Way back ===')
  fs.copyFileSync(BASE + '/plugin-root-pins.json', backup + '/current-plugin-root-pins.json'); fs.copyFileSync(wa('plugins'), backup + '/current-default-whatsapp-settings.json')
  fs.copyFileSync(backup + '/plugin-root-pins.json', BASE + '/plugin-root-pins.json')
  for (const w of [s, t]) fs.renameSync(w.dir + '/plugin-root.json.before-unpin', w.dir + '/plugin-root.json')
  say(`pins identical to the saved original: ${read(BASE + '/plugin-root-pins.json') === read(backup + '/plugin-root-pins.json')}; markers back ${[s, t].map((w) => exists(w.dir + '/plugin-root.json'))}`)
  const cur = JSON.parse(read(wa('plugins'))), old = JSON.parse(read(backup + '/default-whatsapp-settings.json'))
  for (const id of [ids.s, ids.t]) if (old.workspaces?.[id]) cur.workspaces[id] = old.workspaces[id]; else delete cur.workspaces?.[id]
  writeSettings(wa('plugins'), cur)
  say(`default settings after undoing the two entries: ${kept()}`)
  for (const w of all) {
    t0 = Date.now(); start(w)
    const roots = { default: wantB, second: { Chrome: shown.new.Chrome, WhatsApp: shown.new.WhatsApp, Google: shown.new.Google }, third: { Chrome: shown.new.Chrome, WhatsApp: shown.new.WhatsApp } }
    const r = await watch(w, `back-${w.n}`, roots[w.n], t0)
    say(`back ${w.n}: ElevenLabs ${r.final.ElevenLabs?.slice(0, 40)}`)
  }
  say(`way back: plugin services running: ${services().length}`)
  await configure(d, 'Chrome')
  say(`way back: restore Default Chrome Enabled: ${await inPlugin(d, `${switches} const b=state(); for (const i of [1,2]) if (sw()[i]?.getAttribute("aria-checked")==="true") { sw()[i].click(); await w(3000) } return b+" -> "+state()`)}`)
  await doneConfigure(d)
  await quitAll()
}
function lsofCount() {
  const dirs = ['plugins', 'plugins-s2', 'plugins-s3', 'shared/chrome/profiles'].map((r) => `${BASE}/${r}`)
  try { return sh('lsof', ['-Fp', ...dirs.flatMap((x) => ['+D', x])]).trim().split('\n').filter(Boolean).length } catch (e) { return String(e.stdout ?? '').trim().split('\n').filter(Boolean).length }
}

try { await main() } catch (e) { say(`HARNESS ERROR ${e.stack}`); process.exitCode = 1 } finally {
  say(`clock: ${Math.round((Date.now() - T0) / 6000) / 10} min`)
  closeChromes()
  await quitAll().catch(() => {})
  for (const w of all) { try { fs.copyFileSync(w.dir + '/logs/brocrew.log', `${OUT}/${w.n}.log`) } catch {} }
  for (const r of ['plugins', 'plugins-s2', 'plugins-s3']) { try { fs.copyFileSync(`${BASE}/${r}/service.log`, `${OUT}/service-${r}.log`) } catch {} try { fs.copyFileSync(wa(r), `${OUT}/wa-${r}.json`) } catch {} }
  try { fs.copyFileSync(PX + '/proxy.log', OUT + '/proxy.log') } catch {}
  for (const p of ps().filter((p) => p.cmd.includes('proxy.mjs'))) { try { process.kill(p.pid) } catch {} }
  process.exit(process.exitCode ?? 0)
}
