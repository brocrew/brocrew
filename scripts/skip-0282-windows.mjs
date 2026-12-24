// Disposable Windows timing harness. Fictional workspace only.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync, renameSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at < 0 ? fallback : process.argv[at + 1]
}
const OLD = arg('old')
const NEW = arg('new')
const OUT = arg('out')
const BASE = arg('base')
const SIZE = arg('size', 'run')
const PORT = 9447
const DATA = join(BASE, 'data')
const DB = join(DATA, 'brobot2.sqlite')
let LOG = join(DATA, 'logs', 'brocrew.log')
const SIX = [
  'events_turn_fold_idx',
  'events_routed_status_idx',
  'events_pieces_keys_idx',
  'events_routed_keys_idx',
  'events_questions_payload_idx',
  'turn_last_ending_idx',
]
const summary = { size: SIZE, cases: [], notes: [] }
mkdirSync(OUT, { recursive: true })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const say = (...parts) => {
  const line = `[${new Date().toISOString()}] ${parts.join(' ')}`
  console.log(line)
  appendFileSync(join(OUT, 'run.log'), `${line}\n`)
}
const save = () => writeFileSync(join(OUT, `summary-${SIZE}.json`), JSON.stringify(summary, null, 1))
const seconds = (ms) => Math.round(ms / 100) / 10

async function until(test, ms, step = 100) {
  const end = Date.now() + ms
  for (;;) {
    const value = await test()
    if (value) return value
    if (Date.now() > end) return null
    await sleep(step)
  }
}
const powershell = (script, timeout = 120_000) =>
  spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    timeout,
    windowsHide: true,
  })
const rowsOf = (json) => {
  const text = String(json ?? '').trim()
  if (text === '') return []
  const parsed = JSON.parse(text)
  return Array.isArray(parsed) ? parsed : [parsed]
}

// ---- the installer, the running app, the screen
function installedEntries() {
  const script = [
    "$keys = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'",
    '$rows = @(foreach ($key in $keys) { if (Test-Path $key) { Get-ChildItem $key | ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.DisplayName -like "BroCrew*" } | Select-Object DisplayName,DisplayVersion,InstallLocation,UninstallString } })',
    'ConvertTo-Json -Compress -InputObject $rows',
  ].join('\n')
  const answer = powershell(script)
  if (answer.status !== 0) say('registry read failed', String(answer.stderr).slice(0, 300))
  return rowsOf(answer.stdout)
}
function usualFolder() {
  const root = join(process.env.LOCALAPPDATA ?? '', 'Programs')
  if (!existsSync(root)) return null
  for (const name of readdirSync(root)) {
    const inner = join(root, name)
    if (existsSync(join(inner, 'BroCrew.exe'))) return inner
    for (const deeper of existsSync(inner) && statSync(inner).isDirectory() ? readdirSync(inner) : [])
      if (existsSync(join(inner, deeper, 'BroCrew.exe'))) return join(inner, deeper)
  }
  return null
}
function installFolder(entry) {
  if (entry?.InstallLocation) return entry.InstallLocation.replace(/[\\/]+$/, '')
  const uninstaller = /^"([^"]+)"/.exec(String(entry?.UninstallString ?? ''))?.[1]
  return uninstaller === undefined ? null : uninstaller.replace(/[\\/][^\\/]+$/, '')
}
function runInstaller(installer, label) {
  const began = Date.now()
  const done = spawnSync(installer, ['/S'], { timeout: 900_000, windowsHide: true })
  const entries = installedEntries()
  const folder = installFolder(entries[0]) ?? usualFolder()
  const exe =
    folder === null || !existsSync(folder)
      ? null
      : readdirSync(folder)
          .filter((name) => /\.exe$/i.test(name) && !/^(uninstall|elevate)/i.test(name))
          .map((name) => join(folder, name))
          .sort((a, b) => statSync(b).size - statSync(a).size)[0]
  const facts = {
    label,
    exit: done.status,
    seconds: seconds(Date.now() - began),
    entries: entries.map((one) => ({ name: one.DisplayName, version: one.DisplayVersion })),
    folder,
    exe,
  }
  say('installer', JSON.stringify(facts))
  return facts
}
const taskkill = (pid) =>
  spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 60_000 })

/** WM_CLOSE to each titled top-level window of the process, as the close button does. */
function askToClose(pid) {
  const script = `$source = @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class Wins {
  public delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  public static int Close(uint wanted) {
    int n = 0;
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pid == wanted) {
        var kind = new StringBuilder(256); var title = new StringBuilder(256);
        GetClassName(h, kind, 256); GetWindowText(h, title, 256);
        if (kind.ToString() == "Chrome_WidgetWin_1" && IsWindowVisible(h)) { PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero); n++; }
      }
      return true;
    }, IntPtr.Zero);
    return n;
  }
}
'@
Add-Type -TypeDefinition $source
[Wins]::Close(${pid})`
  return Number(String(powershell(script).stdout).trim().split(/\s+/).pop() ?? 0)
}
async function pagesNow() {
  try {
    const answer = await fetch(`http://127.0.0.1:${PORT}/json/list`, {
      signal: AbortSignal.timeout(3000),
    })
    return (await answer.json()).filter((page) => page.type === 'page')
  } catch {
    return []
  }
}
function cdp(url, method, params = {}) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url)
    const timer = setTimeout(() => {
      socket.close()
      reject(new Error(`${method} timed out`))
    }, 20_000)
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method, params }))
    socket.onmessage = (message) => {
      const body = JSON.parse(message.data)
      if (body.id !== 1) return
      clearTimeout(timer)
      socket.close()
      resolve(body.result)
    }
    socket.onerror = () => {
      clearTimeout(timer)
      reject(new Error(`${method} failed`))
    }
  })
}
const logLines = () => (existsSync(LOG) ? readFileSync(LOG, 'utf8').split(/\r?\n/) : [])
const stampOf = (line) => Date.parse(/^\[([^\]]+)\]/.exec(line)?.[1] ?? '')
const builtCount = () => logLines().filter((line) => /built the index /.test(line)).length
function timelineOf(began) {
  return logLines()
    .filter((line) =>
      /built the index|database-migration (start|end)|first-list (start|end)|workspace-admission end|\(stall\)|workspace-recovery (start|end)/.test(
        line,
      ),
    )
    .map((line) => [seconds(stampOf(line) - began), line.replace(/^\[[^\]]+\]\s*/, '').slice(0, 140)])
}
function launch(exe, label) {
  rmSync(join(DATA, 'logs'), { recursive: true, force: true })
  const began = Date.now()
  const child = spawn(exe, [`--user-data-dir=${DATA}`, `--remote-debugging-port=${PORT}`], {
    env: { ...process.env, BROCREW_QA: '1', BROCREW_SKIP_UPDATE_CHECK: '1' },
    stdio: 'ignore',
  })
  const run = { label, began, child, exitedAt: null, code: null, firstPageAt: null, shots: {} }
  child.on('exit', (code) => {
    run.exitedAt = Date.now()
    run.code = code
  })
  say('launched', label, 'pid', child.pid)
  return run
}
const hasFirstListEnd = () => logLines().some((line) => /first-list end/.test(line))
async function stopRun(run, way) {
  const began = Date.now()
  let asked = null
  if (way === 'quit') {
    // The window may not be up yet: ask again until a window has been asked.
    await until(() => {
      asked = askToClose(run.child.pid)
      return asked > 0 || run.exitedAt !== null
    }, 30_000, 250)
  } else taskkill(run.child.pid)
  const gone = await until(() => run.exitedAt !== null, 120_000, 200)
  if (gone === null && way === 'quit') taskkill(run.child.pid)
  await sleep(1500)
  return { way, windowsAsked: asked, exited: gone !== null, secondsToExit: seconds((run.exitedAt ?? Date.now()) - began) }
}

async function windowFacts(page) {
  const read = await cdp(page.webSocketDebuggerUrl, 'Runtime.evaluate', {
    expression: `(() => {
      const bar = document.querySelector('[data-cy="recovery-progress"] progress')
      const box = bar ? bar.getBoundingClientRect() : null
      return {
        heading: document.querySelector('[data-cy="recovery-heading"]')?.textContent?.trim() ?? null,
        body: [...document.querySelectorAll('[data-cy="recovery-body"]')].map((el) => el.textContent.trim()),
        bar: bar ? { hasValue: bar.hasAttribute('value'), position: bar.position, x: box.x, y: box.y, width: box.width, height: box.height } : null,
      }
    })()`,
    returnByValue: true,
  })
  return read.result?.value ?? null
}
const headingNow = async () => {
  const page = (await pagesNow())[0]
  if (page === undefined) return null
  try {
    return (await windowFacts(page))?.heading ?? null
  } catch {
    return null
  }
}
async function startAndWatch(exe, label) {
  const run = launch(exe, label)
  summary.launchUTC = new Date(run.began).toISOString()
  const seen = []
  const end = Date.now() + 1_800_000
  while (Date.now() < end && run.exitedAt === null && !hasFirstListEnd()) {
    const heading = await headingNow()
    if (builtCount() > (summary.observed || 0)) {
      summary.observed = builtCount()
      summary.timeline = timelineOf(run.began)
      say('progress', JSON.stringify(summary.timeline.at(-1)))
      save()
    }
    const at = seconds(Date.now() - run.began)
    if (heading !== null && seen.at(-1)?.heading !== heading) {
      seen.push({ at, heading })
      say('window says', heading, 'at', at)
    }
    await sleep(2000)
  }
  return { run, seen, finished: hasFirstListEnd() }
}

function tablesAndIndexes() {
  const db = new DatabaseSync(DB, { readOnly: false })
  try {
    const names = (type) =>
      db.prepare(`SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%' ORDER BY name`).all(type).map((row) => row.name)
    const tables = names('table')
    const counts = {}
    for (const table of ['session', 'sessions', 'events', 'turn'])
      if (tables.includes(table)) counts[table] = db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n
    return {
      migrations: db.prepare('SELECT count(*) AS n FROM __drizzle_migrations').get().n,
      tables: tables.length,
      indexes: names('index'),
      counts,
      quickCheck: db.prepare('PRAGMA quick_check').all().map((row) => Object.values(row)[0]).join(';'),
    }
  } finally {
    db.close()
  }
}


const keepLog = (label) => {
  try {
    if (existsSync(LOG)) copyFileSync(LOG, join(OUT, `log-${label}.log`))
  } catch {
    // The log is evidence only.
  }
}
/** What the data folder holds besides the database, the caches and the logs: name, size, first bytes' hash. */
function snapshotOfTheFolder() {
  const skip = /^(Cache|Code Cache|GPUCache|Dawn|DIPS|Network|Session Storage|Local Storage|Crashpad|Shared Dictionary|blob_storage|logs|backups|brobot2\.sqlite|Partitions|Service Worker|WebStorage|SharedStorage|Trust Tokens|component_crx_cache|Singleton|lockfile|DevToolsActivePort|Preferences|Cookies)/
  const out = {}
  const walk = (dir, rel, depth) => {
    for (const name of readdirSync(dir)) {
      if (skip.test(name)) continue
      const path = join(dir, name)
      const stat = statSync(path)
      if (stat.isDirectory()) {
        if (depth < 2) walk(path, `${rel}${name}/`, depth + 1)
      } else out[`${rel}${name}`] = { size: stat.size, sha: stat.size < 1_000_000 ? createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 12) : 'big' }
    }
  }
  walk(DATA, '', 0)
  return out
}
function ledgersOfTheStates() {
  const db = new DatabaseSync(DB, { readOnly: false })
  try {
    const rows = db.prepare(`SELECT session_id AS s, type AS t, count(*) AS n FROM events WHERE session_id LIKE 'state-%' GROUP BY 1, 2`).all()
    const out = {}
    for (const { s, t, n } of rows) (out[s] ??= {})[t] = n
    const turns = db.prepare(`SELECT session_id AS s, count(*) AS n, sum(closed_at IS NULL) AS open FROM turn WHERE session_id LIKE 'state-%' GROUP BY 1`).all()
    for (const { s, n, open } of turns) (out[s] ??= {})._turns = `${n} turns, ${open} open`
    const status = db.prepare(`SELECT id AS s, status FROM provider_session WHERE id LIKE 'state-%'`).all()
    for (const { s, status: st } of status) (out[s] ??= {})._status = st
    const hasReminders = db.prepare("SELECT 1 AS yes FROM sqlite_master WHERE name = 'scheduled_work'").get() !== undefined
    const reminders = hasReminders ? db.prepare(`SELECT id, next_due_at AS due, delivered_at AS delivered FROM scheduled_work WHERE id LIKE 'state-%'`).all() : []
    out._reminders = reminders
    out._details = db
      .prepare(
        `SELECT session_id AS s, type AS t, substr(payload, 1, 220) AS p FROM events WHERE session_id LIKE 'state-%' AND type NOT IN ('assistant_delta', 'launched', 'user_turn', 'message_queued', 'question_asked', 'request_routed') ORDER BY session_id, ordinal`,
      )
      .all()
    out._turnEnds = db.prepare(`SELECT id, closed_at AS closed, end_reason AS why FROM turn WHERE session_id LIKE 'state-%'`).all()
    return out
  } finally {
    db.close()
  }
}
async function phaseOld() {
  const installed = runInstaller(OLD, 'old build')
  summary.oldInstall = installed
  if (installed.exe === null) throw new Error('no old program')
  const { run, seen, finished } = await startAndWatch(installed.exe, 'old-first')
  summary.firstStartOld = { headings: seen, finished, secondsToList: finished ? seconds(stampOf(logLines().filter((l) => /first-list end/.test(l)).at(-1)) - run.began) : null, indexesBuilt: builtCount() }
  await sleep(3000)
  summary.oldQuit = await stopRun(run, 'quit')
  keepLog('old-first')
  await sleep(2000)
  summary.afterOld = tablesAndIndexes()
  say('old build wrote', JSON.stringify({ ...summary.afterOld, indexes: summary.afterOld.indexes.length }))
  save()
}

import { TURN_FOLD_INDEX } from '../apps/desktop/src/main/db/turn-fold-index.ts'
const sql = 'CREATE INDEX ' + TURN_FOLD_INDEX.name + ' ON ' + TURN_FOLD_INDEX.on
const seed = join(BASE, 'saved')
const original = join(seed, 'brobot2.sqlite')
const direct = (file, mode) => JSON.parse(execFileSync('python', ['scripts/direct-read.py', file, mode], {encoding:'utf8'}))
const utc = () => new Date().toISOString()
const elapsed = t => (performance.now() - t) / 1000
const restore = () => {
  const t = performance.now()
  rmSync(DATA, {recursive:true, force:true, maxRetries:5})
  const copied = spawnSync('robocopy.exe', [seed, DATA, '/E', '/J', '/R:2', '/W:1', '/NP', '/NFL', '/NDL'], {encoding:'utf8'})
  if (copied.status === null || copied.status < 1 || copied.status >= 8) throw Error('restore: ' + copied.status + ' ' + copied.stdout)
  const restored = direct(DB,'hash')
  if (restored.sha256 !== summary.seed.sha256) throw Error('changed bytes')
  return {restored, seconds:elapsed(t)}
}
function prepare(readStates) {
  const prep = restore()
  const t = performance.now()
  const check = tablesAndIndexes()
  prep.checkSeconds = elapsed(t)
  prep.check = check
  if (check.quickCheck !== 'ok' || check.counts.events !== 5251010 || check.indexes.some(i => SIX.includes(i))) throw Error('unexpected fixture')
  if (readStates) {
    const t2 = performance.now()
    snapshotOfTheFolder()
    ledgersOfTheStates()
    prep.stateReadSeconds = elapsed(t2)
  }
  prep.ready = utc()
  say('prepared', JSON.stringify({...prep,check:check.counts}))
  return prep
}
async function plain(readStates, analyze=false, mode='pause') {
  const prep = mode === 'cold' ? restore() : prepare(readStates)
  if (mode === 'install') {
    prep.installed = runInstaller(NEW, 'install before standalone SQL')
    if (prep.installed.exit !== 0 || !prep.installed.exe) throw Error('installer failed')
  } else if (mode === 'pause') {
    await sleep(30000)
  }
  const db = new DatabaseSync(DB)
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA journal_size_limit=8388608; PRAGMA wal_autocheckpoint=250; PRAGMA foreign_keys=ON')
    const stats = db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='sqlite_stat1'").get().n
    if (analyze) db.exec('ANALYZE')
    const details = db.prepare('SELECT sqlite_version() AS version, (SELECT synchronous FROM pragma_synchronous) AS sync').get()
    const start = utc()
    say('plain CREATE INDEX begins', start)
    const cpu = process.cpuUsage()
    const t = performance.now()
    db.exec(sql)
    const result = {start, seconds:elapsed(t), cpuUs:process.cpuUsage(cpu), end:utc(), stats, analyze, details}
    say('plain result',JSON.stringify(result))
    return {...result,prep}
  } finally { db.close() }
}
async function measure() {
  const states = arg('states') === 'yes'
  summary.states = states
  summary.sql = sql
  summary.seed = JSON.parse(readFileSync(join(OUT,'seed.json'),'utf8'))
  summary.disk = direct(original,'speed')
  say('unbuffered read', JSON.stringify(summary.disk))
  save()
  if (SIZE === 'diagnostic') {
    // Same preparation as the first two machines but run SQLite instead of launching the app.
    summary.postInstall = await plain(true, false, 'install')
    save()
    // Independently time a scan on an unbuffered restore without quick_check warming the file.
    summary.cold = await plain(false, false, 'cold')
    return
  }
  summary.plain = await plain(states)
  save()
  if (SIZE === 'contrast') {
    if (!summary.plain.stats && summary.plain.seconds > 120) {
      summary.analyzed = await plain(states,true)
    }
    return
  }
  summary.appPrep = prepare(states)
  const installed = runInstaller(NEW, SIZE)
  summary.install = installed
  if (installed.exit !== 0 || !installed.exe) throw Error('install failed')
  const {run, seen, finished} = await startAndWatch(installed.exe, SIZE)
  summary.headings = seen
  summary.finished = finished
  summary.secondsToList = finished ? seconds(stampOf(logLines().find(l=>/first-list end/.test(l))) - run.began) : null
  summary.timeline = timelineOf(run.began)
  summary.built = logLines().filter(l=>l.includes('built the index'))
  say('list',summary.secondsToList,JSON.stringify(summary.built))
  save()
  await sleep(3000)
  keepLog(SIZE)
  summary.quit = await stopRun(run, 'quit')
  if (!finished || builtCount() !== SIX.length || !summary.quit.exited) throw Error('incomplete launch')
}
if (process.platform !== 'win32' || BASE !== 'C:\\bc') throw Error('use the disposable Windows runner')
const phase = arg('phase')
if (phase === 'old') {
  await phaseOld()
  if (!summary.oldQuit.exited || summary.oldInstall.exit !== 0 || summary.afterOld.indexes.length !== 63) throw Error('old build setup failed')
}
else if (phase === 'save') {
  if (existsSync(DB+'-wal') && statSync(DB+'-wal').size) throw Error('uncheckpointed database')
  renameSync(DATA,seed)
  writeFileSync(join(OUT,'seed.json'),JSON.stringify(direct(original,'hash')))
} else {
  const samples = join(OUT,SIZE+'-drive.jsonl')
  spawn('pwsh.exe',['-NoProfile','-NonInteractive','-File','scripts/sample-drive.ps1',samples],{stdio:'inherit'})
  try { await measure() } finally {
    writeFileSync(samples+'.done','')
    save()
  }
}
