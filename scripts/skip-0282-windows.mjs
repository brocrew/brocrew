// Scratch (never merged): the update from an older public build straight to today's main on Windows: the old build writes a workspace, made-up conversations and
// states left mid-work are added, today's main build is installed over it and started; then 0.2.82 is put back over it. Node built-ins only.
//
//   --old <installer> --new <installer> --seed <the made-up database, in the data folder>
//   --base <folder for the data and the logs> --out <folder for the evidence> --size <label>
//   --tries <cuts per way> --cut <the number of indexes built when the cut is made>
//
// The cases: U = the new installer run silently over the running old build, then the first start;
// C = the start again; Q = an ordinary quit part way through the build (WM_CLOSE, as the close
// button), then the check and the start again; K = a kill (taskkill /T /F) part way, the same.
import { spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync,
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
const TRIES = Number(arg('tries', '2'))
const CUT = Number(arg('cut', '2'))
const PORT = 9447
const DATA = join(BASE, 'data')
const DB = join(DATA, 'brobot2.sqlite')
let LOG = join(DATA, 'logs', 'brocrew.log')
const DEFAULT_UPDATE = arg('default-update', '0') === '1'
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
function exeOf(folder) {
  if (folder === null || !existsSync(folder)) return null
  return (
    readdirSync(folder)
      .filter((name) => /\.exe$/i.test(name) && !/^(uninstall|elevate)/i.test(name))
      .map((name) => join(folder, name))
      .sort((a, b) => statSync(b).size - statSync(a).size)[0] ?? null
  )
}
function processesOf(folder) {
  if (folder === null) return []
  const escaped = folder.replace(/'/g, "''")
  const script = `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith('${escaped}', [StringComparison]::OrdinalIgnoreCase) } | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress`
  return rowsOf(powershell(script).stdout)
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
function desktopShot(label) {
  const path = join(OUT, `${label}-desktop.png`).replace(/'/g, "''")
  powershell(
    `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.SystemInformation]::VirtualScreen; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $bmp.Save('${path}')`,
    60_000,
  )
}

// ---- the page, through the debugging port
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
async function shot(label) {
  const rows = []
  let n = 0
  for (const page of await pagesNow()) {
    n++
    try {
      const png = await cdp(page.webSocketDebuggerUrl, 'Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(OUT, `${label}-${n}.png`), Buffer.from(png.data, 'base64'))
      const text = await cdp(page.webSocketDebuggerUrl, 'Runtime.evaluate', {
        expression: 'document.body ? document.body.innerText.slice(0, 500) : ""',
        returnByValue: true,
      })
      rows.push({ url: page.url.slice(0, 120), text: text.result?.value ?? '' })
    } catch (error) {
      rows.push({ url: page.url.slice(0, 120), error: String(error) })
    }
  }
  try {
    desktopShot(label)
  } catch {
    // The desktop picture is a bonus.
  }
  writeFileSync(join(OUT, `${label}.json`), JSON.stringify(rows, null, 1))
  return rows
}

// ---- the log, the database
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
function indexesPresent() {
  const db = new DatabaseSync(DB, { readOnly: false })
  try {
    const names = db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND name IN (${SIX.map((n) => `'${n}'`).join(',')})`,
      )
      .all()
      .map((row) => row.name)
    return names
  } finally {
    db.close()
  }
}
function checkDatabase(label) {
  const began = Date.now()
  const db = new DatabaseSync(DB, { readOnly: false })
  try {
    const names = db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND name IN (${SIX.map((n) => `'${n}'`).join(',')})`,
      )
      .all()
      .map((row) => row.name)
    const quick = db.prepare('PRAGMA quick_check').all()
    const facts = {
      label,
      indexes: names.length,
      which: names.map((name) => name.replace(/_idx$/, '')),
      quickCheck: quick.map((row) => Object.values(row)[0]).join(';'),
      checkSeconds: seconds(Date.now() - began),
    }
    say('database', JSON.stringify(facts))
    return facts
  } finally {
    db.close()
  }
}
function resetToTheOldState() {
  const db = new DatabaseSync(DB, { readOnly: false })
  try {
    for (const name of SIX) db.exec(`DROP INDEX IF EXISTS ${name}`)
    // As the last release leaves it: the newest migration not yet applied, so this start makes the copy first.
    db.exec('DROP TABLE IF EXISTS scheduled_work')
    db.exec('DELETE FROM __drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM __drizzle_migrations)')
    summary.migrationsRecordedBefore = db.prepare('SELECT count(*) AS n FROM __drizzle_migrations').get().n
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  } finally {
    db.close()
  }
  rmSync(join(DATA, 'logs'), { recursive: true, force: true })
  rmSync(join(DATA, 'backups'), { recursive: true, force: true })
}

// ---- one launch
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
/** Pictures at fixed offsets and the first page's time, until `done` or `ms` is up. */
async function watch(run, done, ms, picturesAt = [3, 8, 20, 45, 90, 180]) {
  const end = Date.now() + ms
  const taken = new Set()
  while (Date.now() < end && run.exitedAt === null) {
    const offset = (Date.now() - run.began) / 1000
    if (run.firstPageAt === null && (await pagesNow()).length > 0) run.firstPageAt = Date.now()
    for (const at of picturesAt)
      if (offset >= at && !taken.has(at)) {
        taken.add(at)
        run.shots[at] = (await shot(`${run.label}-${at}s`)).map((row) => row.text?.slice(0, 80) ?? '')
      }
    if (await done()) return true
    await sleep(200)
  }
  return false
}
const hasFirstListEnd = () => logLines().some((line) => /first-list end/.test(line))

async function startAndFinish(exe, label) {
  const run = launch(exe, label)
  const finished = await watch(run, hasFirstListEnd, 1_500_000)
  const usableAt = Date.now()
  await sleep(1500)
  const facts = {
    label,
    finished,
    secondsToFirstPage: run.firstPageAt === null ? null : seconds(run.firstPageAt - run.began),
    secondsToList: finished
      ? seconds(
          stampOf(logLines().filter((line) => /first-list end/.test(line)).at(-1)) - run.began,
        )
      : null,
    indexesBuilt: builtCount(),
    timeline: timelineOf(run.began),
    whatThePersonSaw: run.shots,
    secondsWatched: seconds(usableAt - run.began),
  }
  say('start', JSON.stringify({ ...facts, timeline: undefined }))
  return { run, facts }
}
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


// ---- the update the way the old build itself does it (reopen-after-update.ts of 0.2.71)
const mainOnes = (rows) => rows.filter((row) => !String(row.CommandLine ?? '').includes('--type='))
function startInstallerDetached(installer, args) {
  const child = spawn(installer, args, { detached: true, stdio: 'ignore' })
  child.unref()
  return child.pid
}
const launchIds = () =>
  [...new Set(logLines().map((line) => /launch: '([^']+)'/.exec(line)?.[1]).filter(Boolean))]

/**
 * The running old build closes itself (WM_CLOSE) and, as it does on its way out, starts the new
 * installer detached with the options the old build uses; then nothing is touched. Says whether
 * BroCrew came back by itself, on the data, and only once.
 */
async function updateTheWayTheOldBuildDoes(label, installerArgs, oldRun, folderAfter) {
  const startedAt = Date.now()
  const oldIds = new Set(launchIds())
  const asked = askToClose(oldRun.child.pid)
  await sleep(300)
  const installerPid = startInstallerDetached(NEW, installerArgs)
  say('update', label, 'closing the old build, installer started with', installerArgs.join(' '))
  const entries = () => installedEntries()
  // The new program starts by itself after the install.
  const exe = await until(() => {
    const folder = installFolder(entries()[0])
    if (folder === null || !existsSync(folder)) return null
    const found = mainOnes(processesOf(folder))
    return found.length > 0 ? { folder, found } : null
  }, 600_000, 2000)
  const facts = {
    label,
    installerArgs,
    oldClosedByWindowsAsked: asked,
    oldExited: oldRun.exitedAt !== null,
    cameBackByItself: exe !== null,
    secondsUntilItCameBack: exe === null ? null : seconds(Date.now() - startedAt),
    installedVersion: entries().map((one) => one.DisplayVersion),
    pictures: [],
  }
  if (exe === null) {
    desktopShot(`${label}-nothing-came-back`)
    say('update', JSON.stringify(facts))
    return { facts, folder: installFolder(entries()[0]) }
  }
  const folder = exe.folder
  const began = Date.now()
  const listEndedAfter = () =>
    logLines().some((line) => /first-list end/.test(line) && stampOf(line) >= startedAt)
  const done = await until(() => listEndedAfter(), 1_500_000, 1000)
  for (const at of [5, 20, 60]) {
    // Pictures of the screen while it starts; the page is not reachable (no debugging port).
    if ((Date.now() - began) / 1000 < at) await sleep(Math.max(0, at * 1000 - (Date.now() - began)))
    desktopShot(`${label}-${at}s-after-it-came-back`)
  }
  await sleep(60_000)
  facts.firstListEnded = done !== null
  facts.secondsFromTheUpdateToTheList = done === null ? null : seconds(stampOf(logLines().filter((line) => /first-list end/.test(line) && stampOf(line) >= startedAt).at(0)) - startedAt)
  facts.mainProcessesAfterAMinute = mainOnes(processesOf(folder)).length
  facts.newLaunchesInTheLog = launchIds().filter((id) => !oldIds.has(id)).length
  facts.indexesBuilt = builtCount()
  facts.timeline = timelineOf(startedAt).filter(([offset]) => offset >= 0)
  facts.theOnlyOne = facts.mainProcessesAfterAMinute === 1 && facts.newLaunchesInTheLog === 1
  say('update', JSON.stringify({ ...facts, timeline: undefined }))
  for (const row of mainOnes(processesOf(folder))) {
    askToClose(row.ProcessId)
  }
  await until(() => mainOnes(processesOf(folder)).length === 0, 120_000, 500)
  for (const row of processesOf(folder)) taskkill(row.ProcessId)
  return { facts, folder }
}

/** The default workspace's data folder: the one an old build started with no data folder makes. */
function defaultFolderMade(sinceMs) {
  const roots = [process.env.APPDATA, process.env.LOCALAPPDATA].filter(Boolean)
  const look = (dir, depth) => {
    if (depth > 3 || !existsSync(dir)) return null
    const log = join(dir, 'logs', 'brocrew.log')
    if (existsSync(log) && statSync(log).mtimeMs >= sinceMs - 5000) return dir
    for (const name of readdirSync(dir)) {
      if (/^(Programs|Temp|Microsoft|Packages|pip|npm|NuGet)$/i.test(name)) continue
      const inner = join(dir, name)
      try {
        if (statSync(inner).isDirectory()) {
          const found = look(inner, depth + 1)
          if (found !== null) return found
        }
      } catch {
        // A folder that cannot be read is no candidate.
      }
    }
    return null
  }
  for (const root of roots) {
    const found = look(root, 0)
    if (found !== null) return found
  }
  return null
}

/** The window's own words and where its bar is, read through the page. */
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
async function clipOf(page, box) {
  const png = await cdp(page.webSocketDebuggerUrl, 'Page.captureScreenshot', {
    format: 'png',
    clip: { x: box.x, y: box.y, width: Math.max(1, box.width), height: Math.max(1, box.height), scale: 1 },
  })
  return Buffer.from(png.data, 'base64')
}
const sha = (buffer) => createHash('sha256').update(buffer).digest('hex').slice(0, 12)
const stallsNow = () => logLines().filter((line) => /\(stall\)/.test(line)).length

// ---- the cases
const CUTS = Number(arg('cuts', '0'))
const headingNow = async () => {
  const page = (await pagesNow())[0]
  if (page === undefined) return null
  try {
    return (await windowFacts(page))?.heading ?? null
  } catch {
    return null
  }
}
function backupsListing() {
  const folder = join(DATA, 'backups')
  if (!existsSync(folder)) return []
  return readdirSync(folder).map((name) => {
    const inner = join(folder, name)
    let files = []
    try {
      files = statSync(inner).isDirectory() ? readdirSync(inner) : []
    } catch {
      files = []
    }
    return { name: name.slice(0, 8), unfinished: files.includes('unfinished'), files: files.length }
  })
}
const migrationsRecorded = () => {
  const db = new DatabaseSync(DB, { readOnly: false })
  try {
    return db.prepare('SELECT count(*) AS n FROM __drizzle_migrations').get().n
  } finally {
    db.close()
  }
}
const copyMs = () => {
  const line = logLines().find((one) => /workspace-recovery end/.test(one))
  return line === undefined ? null : Number(/ms: (\d+)/.exec(line)?.[1] ?? NaN)
}

/** Launches, samples the window's heading every two seconds until the first list ends. */
async function startAndWatch(exe, label, stopWhen) {
  const run = launch(exe, label)
  const seen = []
  let stopped = null
  const end = Date.now() + 1_800_000
  while (Date.now() < end && run.exitedAt === null && !hasFirstListEnd()) {
    const heading = await headingNow()
    const at = seconds(Date.now() - run.began)
    if (heading !== null && seen.at(-1)?.heading !== heading) {
      seen.push({ at, heading })
      say('window says', heading, 'at', at)
    }
    if (stopWhen !== undefined && stopped === null && stopWhen(heading, at)) {
      stopped = { at }
      break
    }
    await sleep(2000)
  }
  return { run, seen, stopped, finished: hasFirstListEnd() }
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
function folderDiff(before, after) {
  const added = Object.keys(after).filter((k) => !(k in before))
  const removed = Object.keys(before).filter((k) => !(k in after))
  const changed = Object.keys(after).filter((k) => k in before && before[k].sha !== after[k].sha)
  return { added, removed, changed }
}
/** Event kinds per conversation, for the ones the made-up states live in. */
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
const problemsInTheLog = () =>
  logLines().filter((line) => /\[(warn|error)\]/.test(line) && !/\(stall\)/.test(line)).map((line) => line.replace(/^\[[^\]]+\]\s*/, '').slice(0, 200))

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

async function phaseNew() {
  summary.beforeNew = tablesAndIndexes()
  summary.folderBefore = snapshotOfTheFolder()
  summary.statesBefore = ledgersOfTheStates()
  say('before the update', JSON.stringify({ ...summary.beforeNew, indexes: summary.beforeNew.indexes.length }))
  const installed = runInstaller(NEW, "today's main build")
  summary.newInstall = installed
  if (installed.exe === null) throw new Error('no new program')
  const { run, seen, finished } = await startAndWatch(installed.exe, 'new-over-old')
  summary.headings = seen
  summary.finished = finished
  summary.secondsToList = finished ? seconds(stampOf(logLines().filter((l) => /first-list end/.test(l)).at(-1)) - run.began) : null
  summary.copyAndRecoverySeconds = copyMs() === null ? null : seconds(copyMs())
  summary.timeline = timelineOf(run.began)
  summary.stalls = logLines().filter((l) => /\(stall\)/.test(l)).length
  summary.backups = backupsListing()
  await sleep(25_000) // what the start does after the list: reminders, stranded work, plugins
  summary.windowAfter = (await shot('new-after-30s')).map((row) => row.text?.slice(0, 160))
  summary.problems = problemsInTheLog()
  keepLog('new-first')
  summary.quit = await stopRun(run, 'quit')
  await sleep(2000)
  summary.afterNew = tablesAndIndexes()
  summary.indexesBuiltByTheUpdate = summary.afterNew.indexes.filter((n) => !summary.beforeNew.indexes.includes(n))
  summary.indexesGone = summary.beforeNew.indexes.filter((n) => !summary.afterNew.indexes.includes(n))
  summary.folderAfter = snapshotOfTheFolder()
  summary.folderChanges = folderDiff(summary.folderBefore, summary.folderAfter)
  summary.statesAfter = ledgersOfTheStates()
  // An ordinary start of the same build, for the comparison.
  const again = await startAndWatch(installed.exe, 'new-ordinary')
  summary.ordinaryStart = { finished: again.finished, secondsToList: again.finished ? seconds(stampOf(logLines().filter((l) => /first-list end/.test(l)).at(-1)) - again.run.began) : null }
  await sleep(3000)
  summary.ordinaryQuit = await stopRun(again.run, 'quit')
  keepLog('new-ordinary')
  say('after the update', JSON.stringify({ ...summary.afterNew, indexes: summary.afterNew.indexes.length }))
  save()
}

async function phaseBack() {
  summary.beforeBack = tablesAndIndexes()
  summary.statesBeforeBack = ledgersOfTheStates()
  const installed = runInstaller(OLD, 'old build put back')
  summary.backInstall = installed
  const { run, seen, finished } = await startAndWatch(installed.exe, 'old-put-back')
  summary.backHeadings = seen
  summary.backFinished = finished
  summary.backSecondsToList = finished ? seconds(stampOf(logLines().filter((l) => /first-list end/.test(l)).at(-1)) - run.began) : null
  await sleep(15_000)
  summary.backWindow = (await shot('back-after-15s')).map((row) => row.text?.slice(0, 160))
  summary.backProblems = problemsInTheLog()
  keepLog('back')
  summary.backQuit = await stopRun(run, 'quit')
  await sleep(2000)
  summary.afterBack = tablesAndIndexes()
  summary.statesAfterBack = ledgersOfTheStates()
  // Is a start of the same build right after a start of the other one slow, or only the first after a switch?
  const second = await startAndWatch(installed.exe, 'old-again')
  summary.backAgain = { finished: second.finished, secondsToList: second.finished ? seconds(stampOf(logLines().filter((l) => /first-list end/.test(l)).at(-1)) - second.run.began) : null }
  await sleep(30_000)
  keepLog('back-again')
  summary.backAgainQuit = await stopRun(second.run, 'quit')
  const forward = runInstaller(NEW, "today's main build, again")
  const third = await startAndWatch(forward.exe, 'new-again')
  summary.forwardAgain = { finished: third.finished, secondsToList: third.finished ? seconds(stampOf(logLines().filter((l) => /first-list end/.test(l)).at(-1)) - third.run.began) : null }
  await sleep(30_000)
  keepLog('new-again')
  summary.forwardAgainQuit = await stopRun(third.run, 'quit')
  await sleep(2000)
  summary.afterForwardAgain = tablesAndIndexes()
  save()
}

async function phaseKill() {
  const which = arg('kill', 'index')
  summary.kill = { which, cut: CUT, afterSeconds: Number(arg('after', '4')) }
  summary.beforeNew = tablesAndIndexes()
  say('before the update', JSON.stringify({ ...summary.beforeNew, indexes: summary.beforeNew.indexes.length }))
  const installed = runInstaller(NEW, "today's main build")
  summary.newInstall = installed
  if (installed.exe === null) throw new Error('no new program')
  const copyFirst = (heading, at) => /copy/i.test(heading ?? '') && at >= summary.kill.afterSeconds
  const indexesFirst = () => builtCount() >= CUT
  const { run, seen, stopped } = await startAndWatch(installed.exe, `kill-${which}`, which === 'copy' ? copyFirst : indexesFirst)
  summary.headingsBeforeTheKill = seen
  summary.killedAt = stopped
  if (stopped === null) {
    summary.notes.push(`the ${which} stage was not seen: nothing was cut`)
    summary.noCutQuit = await stopRun(run, 'quit')
  } else {
    summary.indexesBuiltAtTheKill = builtCount()
    summary.backupsAtTheKill = backupsListing()
    summary.kill.done = await stopRun(run, 'kill')
  }
  keepLog('killed')
  await sleep(2000)
  summary.afterKill = tablesAndIndexes()
  summary.backupsAfterTheKill = backupsListing()
  say('after the kill', JSON.stringify({ ...summary.afterKill, indexes: summary.afterKill.indexes.length }))
  // The start again, over what the cut left.
  const again = await startAndWatch(installed.exe, 'after-the-kill')
  summary.startAgain = {
    headings: again.seen,
    finished: again.finished,
    secondsToList: again.finished ? seconds(stampOf(logLines().filter((l) => /first-list end/.test(l)).at(-1)) - again.run.began) : null,
  }
  await sleep(20_000)
  summary.problems = problemsInTheLog()
  keepLog('after-the-kill')
  summary.startAgainQuit = await stopRun(again.run, 'quit')
  await sleep(2000)
  summary.afterStartAgain = tablesAndIndexes()
  summary.indexesBuiltInTheEnd = summary.afterStartAgain.indexes.filter((n) => !summary.beforeNew.indexes.includes(n))
  summary.backupsInTheEnd = backupsListing()
  const ordinary = await startAndWatch(installed.exe, 'ordinary')
  summary.ordinaryStart = { finished: ordinary.finished, secondsToList: ordinary.finished ? seconds(stampOf(logLines().filter((l) => /first-list end/.test(l)).at(-1)) - ordinary.run.began) : null }
  await sleep(3000)
  summary.ordinaryQuit = await stopRun(ordinary.run, 'quit')
  keepLog('ordinary')
  save()
}

const PHASE = arg('phase')
;({ old: phaseOld, new: phaseNew, back: phaseBack, kill: phaseKill })[PHASE]()
  .catch((error) => {
    summary.notes.push(`failed: ${error?.stack ?? error}`)
    say('FAILED', String(error?.stack ?? error))
    process.exitCode = 1
  })
  .finally(() => {
    save()
    for (const folder of [summary.newInstall?.folder, summary.oldInstall?.folder])
      for (const row of processesOf(folder ?? null)) taskkill(row.ProcessId)
    process.exit(process.exitCode ?? 0)
  })
