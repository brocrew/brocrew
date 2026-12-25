// Scratch (never merged): the first start of today's main over the data a released 0.2.82 leaves, beside 0.2.82
// opening that data again itself, on one hosted machine, alternating. Made-up data, no sign-in. Node built-ins only.
//
//   --phase prepare|trials   --old <installer|zip>  --new <installer|zip>
//   --base <folder>  --out <folder for the evidence>  --size <label>  --reps 2  --watch 120
//
// prepare: the old build is installed (kept as base/app/old), starts once on an empty folder (its own first start
//   writes the workspace) and quits; the made-up conversations are added by the job with the app closed; the old
//   build opens the filled data once more, quits, and the data folder is kept as base/d0 ("0.2.82's released data").
// trials: the new build is installed (kept as base/app/new); then, alternating, each trial copies d0 into the live
//   folder and starts one build: old = 0.2.82 again; new = main's first start, then main's second start.
import { spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at < 0 ? fallback : process.argv[at + 1]
}
const WIN = process.platform === 'win32'
const PHASE = arg('phase')
const OLD = arg('old')
const NEW = arg('new')
const OUT = arg('out')
const BASE = arg('base')
const SIZE = arg('size', 'run')
const REPS = Number(arg('reps', '2'))
const WATCH = Number(arg('watch', '120'))
const CONDITIONS = arg('conditions', 'warm,cold').split(',')
const TOOLS = join(BASE, 'tools')
const PORT = 9447
const DATA = join(BASE, 'data')
const D0 = join(BASE, 'd0')
const APP = join(BASE, 'app')
const DB = join(DATA, 'brobot2.sqlite')
const LOG = join(DATA, 'logs', 'brocrew.log')
mkdirSync(OUT, { recursive: true })
mkdirSync(BASE, { recursive: true })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const say = (...parts) => {
  const line = `[${new Date().toISOString()}] ${parts.join(' ')}`
  console.log(line)
  appendFileSync(join(OUT, 'run.log'), `${line}\n`)
}
const seconds = (ms) => Math.round(ms / 100) / 10
const summaryFile = join(OUT, `summary-${SIZE}.json`)
const summary = existsSync(summaryFile)
  ? JSON.parse(readFileSync(summaryFile, 'utf8'))
  : { size: SIZE, platform: process.platform, trials: [] }
const save = () => writeFileSync(summaryFile, JSON.stringify(summary, null, 1))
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
const median = (list) => (list.length === 0 ? null : [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)])
const percentile = (list, p) =>
  list.length === 0 ? null : [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))]

// ---- copying folders: an ordinary copy, never a clone
function copyFolder(from, to) {
  const began = Date.now()
  rmSync(to, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  if (WIN) {
    const done = spawnSync('robocopy', [from, to, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/R:2', '/W:1'], {
      windowsHide: true,
      timeout: 3_600_000,
    })
    if (done.status === null || done.status >= 8) throw new Error(`robocopy ${from} failed: ${done.status}`)
  } else {
    const done = spawnSync('cp', ['-R', from, to], { timeout: 3_600_000 })
    if (done.status !== 0) throw new Error(`cp ${from} failed: ${done.status}`)
  }
  return seconds(Date.now() - began)
}
const folderSize = (folder) => {
  let total = 0
  for (const name of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, name.name)
    if (name.isDirectory()) total += folderSize(path)
    else {
      try {
        total += statSync(path).size
      } catch {
        // gone while counting
      }
    }
  }
  return total
}

// ---- getting the builds ready
function installedEntries() {
  const script = [
    "$keys = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'",
    '$rows = @(foreach ($key in $keys) { if (Test-Path $key) { Get-ChildItem $key | ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.DisplayName -like "BroCrew*" } | Select-Object DisplayName,DisplayVersion,InstallLocation,UninstallString } })',
    'ConvertTo-Json -Compress -InputObject $rows',
  ].join('\n')
  return rowsOf(powershell(script).stdout)
}
function usualFolder() {
  const root = join(process.env.LOCALAPPDATA ?? '', 'Programs')
  if (!existsSync(root)) return null
  for (const name of readdirSync(root)) {
    const inner = join(root, name)
    if (existsSync(join(inner, 'BroCrew.exe'))) return inner
  }
  return null
}
function installFolder(entry) {
  if (entry?.InstallLocation) return entry.InstallLocation.replace(/[\\/]+$/, '')
  const uninstaller = /^"([^"]+)"/.exec(String(entry?.UninstallString ?? ''))?.[1]
  return uninstaller === undefined ? null : uninstaller.replace(/[\\/][^\\/]+$/, '')
}
/** The build kept as a folder of its own to run from: base/app/<name>. */
function keepBuild(source, name) {
  const target = join(APP, name)
  const began = Date.now()
  let from
  if (WIN) {
    const done = spawnSync(source, ['/S'], { timeout: 900_000, windowsHide: true })
    const folder = installFolder(installedEntries()[0]) ?? usualFolder()
    if (folder === null || !existsSync(folder)) throw new Error(`no program after installing ${name}`)
    from = folder
    say('installer', name, 'exit', done.status, 'in', seconds(Date.now() - began), 's, folder', folder)
    copyFolder(folder, target)
    return { name, installSeconds: seconds(Date.now() - began), exe: join(target, 'BroCrew.exe'), from }
  }
  rmSync(target, { recursive: true, force: true })
  mkdirSync(target, { recursive: true })
  const done = spawnSync('ditto', ['-x', '-k', source, target], { timeout: 900_000 })
  if (done.status !== 0) throw new Error(`unzip of ${name} failed`)
  const app = readdirSync(target).find((one) => one.endsWith('.app'))
  const exe = join(target, app, 'Contents', 'MacOS', 'BroCrew')
  if (!existsSync(exe)) throw new Error(`no program in ${name}`)
  spawnSync('xattr', ['-cr', join(target, app)])
  return { name, installSeconds: seconds(Date.now() - began), exe, from: source }
}
function versionOf(build) {
  try {
    if (WIN) {
      const text = powershell(`(Get-Item '${build.exe.replace(/'/g, "''")}').VersionInfo.ProductVersion`).stdout
      return String(text).trim()
    }
    const plist = join(build.exe, '..', '..', 'Info.plist')
    return String(spawnSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', plist], { encoding: 'utf8' }).stdout).trim()
  } catch {
    return null
  }
}

// ---- the page, through the debugging port
async function pagesNow() {
  try {
    const answer = await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(3000) })
    return (await answer.json()).filter((page) => page.type === 'page')
  } catch {
    return []
  }
}
/** One websocket to one page, kept for the run. */
class Page {
  constructor(url) {
    this.url = url
    this.next = 1
    this.waiting = new Map()
    this.socket = null
  }
  async open() {
    await new Promise((resolve, reject) => {
      const socket = new WebSocket(this.url)
      const timer = setTimeout(() => reject(new Error('open timed out')), 10_000)
      socket.onopen = () => {
        clearTimeout(timer)
        resolve()
      }
      socket.onerror = () => {
        clearTimeout(timer)
        reject(new Error('open failed'))
      }
      socket.onmessage = (message) => {
        const body = JSON.parse(message.data)
        const done = this.waiting.get(body.id)
        if (done) {
          this.waiting.delete(body.id)
          done(body)
        }
      }
      socket.onclose = () => {
        for (const done of this.waiting.values()) done({ error: { message: 'closed' } })
        this.waiting.clear()
        this.socket = null
      }
      this.socket = socket
    })
  }
  call(method, params = {}, ms = 20_000) {
    return new Promise((resolve) => {
      if (this.socket === null) return resolve({ error: { message: 'no socket' } })
      const id = this.next++
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        resolve({ error: { message: `${method} timed out` } })
      }, ms)
      this.waiting.set(id, (body) => {
        clearTimeout(timer)
        resolve(body)
      })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }
  close() {
    try {
      this.socket?.close()
    } catch {
      // nothing to close
    }
  }
}
const PROBE = `(() => {
  const items = [...document.querySelectorAll('[data-cy^="open-session-"]')].filter((e) => !/^open-session-tools/.test(e.getAttribute('data-cy'))).length
  const input = document.querySelector('[data-cy="prompt-input"]')
  const typeable = !!input && !input.disabled && !input.readOnly && input.offsetParent !== null
  const anyInput = [...document.querySelectorAll('input:not([type=hidden]), textarea, [contenteditable=""], [contenteditable="true"]')].some((e) => !e.disabled && !e.readOnly && e.offsetParent !== null)
  const text = document.body ? document.body.innerText : ''
  return { items, typeable, anyInput, updating: /Updating/i.test(text), body: text.slice(0, 90).replace(/\\s+/g, ' '), cy: [...new Set([...document.querySelectorAll('[data-cy]')].map((e) => e.getAttribute('data-cy').replace(/sess_[\\w-]+|fictional-[\\w-]+/g, '*')))].slice(0, 30) }
})()`
const OPEN_FIRST = `(() => {
  const named = document.querySelector('[data-cy="open-session-fictional-scale-1"]')
  const one = named ?? [...document.querySelectorAll('[data-cy^="open-session-"]')].find((e) => !/^open-session-tools/.test(e.getAttribute('data-cy')))
  if (!one) return false
  one.click()
  return true
})()`
const TYPE_PROBE = `(async () => {
  const input = document.querySelector('[data-cy="prompt-input"]')
  if (!input) return { ok: false }
  input.focus()
  return { ok: true, tag: input.tagName }
})()`
const AFTER_TYPING = `new Promise((resolve) => {
  const input = document.querySelector('[data-cy="prompt-input"]')
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const value = input ? (input.value ?? input.textContent ?? '') : ''
    resolve({ shown: String(value).includes('k') })
  }))
})`
const CLEAR_TYPED = `(() => {
  const input = document.querySelector('[data-cy="prompt-input"]')
  if (!input) return false
  input.focus(); document.execCommand('selectAll'); document.execCommand('delete'); return true
})()`

// ---- the log and the database
const logLines = () => (existsSync(LOG) ? readFileSync(LOG, 'utf8').split(/\r?\n/) : [])
const stampOf = (line) => Date.parse(/^\[([^\]]+)\]/.exec(line)?.[1] ?? '')
const builtCount = () => logLines().filter((line) => /built the index /.test(line)).length
function stallsSince() {
  const rows = logLines().filter((line) => /\(stall\)/.test(line))
  const longest = rows
    .map((line) => Number(/(?:blocked for up to|longest late tick) (\d+) ms/.exec(line)?.[1] ?? 0))
    .reduce((a, b) => Math.max(a, b), 0)
  return { lines: rows.length, longestMs: longest }
}
function tablesAndIndexes(cheap = false) {
  const db = new DatabaseSync(DB, { readOnly: true })
  try {
    const one = (sql) => db.prepare(sql).get()
    return {
      migrations: one('SELECT count(*) AS n FROM __drizzle_migrations').n,
      indexes: one("SELECT count(*) AS n FROM sqlite_master WHERE type = 'index'").n,
      ...(cheap ? {} : { sessions: one('SELECT count(*) AS n FROM provider_session').n, events: one('SELECT count(*) AS n FROM events').n }),
      fileMB: Math.round(statSync(DB).size / 1e6),
    }
  } catch (error) {
    return { error: String(error).slice(0, 200) }
  } finally {
    db.close()
  }
}
const timelineOf = (began) =>
  logLines()
    .filter((line) =>
      /built the index|database-migration (start|end)|first-list (start|end)|workspace-admission end|workspace-recovery (start|end)|temp|clear/i.test(line),
    )
    .map((line) => [seconds(stampOf(line) - began), line.replace(/^\[[^\]]+\]\s*/, '').slice(0, 150)])
    .slice(0, 40)
const problemsInTheLog = () =>
  logLines().filter((line) => /\[(error|warn)\]/.test(line) && !/\(stall\)|Node\.js 20/.test(line)).map((line) => line.slice(0, 200)).slice(0, 15)

// ---- a cold start: the files the copy just wrote are not in the machine's cache
function coldCache() {
  if (WIN) {
    const ram = join(TOOLS, 'RAMMap64.exe')
    if (!existsSync(ram)) return 'RAMMap is not there'
    const done = []
    for (const flag of ['-Ew', '-Em', '-Es', '-Et', '-E0']) done.push(spawnSync(ram, ['-accepteula', flag], { windowsHide: true, timeout: 180_000 }).status)
    return `RAMMap ${done.join(',')}`
  }
  const done = spawnSync('sudo', ['-n', 'purge'], { timeout: 180_000 })
  return `purge ${done.status}`
}

/** What the copy just wrote is on the disk, not waiting in the machine's cache to be written. */
async function settled() {
  if (WIN) {
    const done = powershell('Write-VolumeCache -DriveLetter C; "flushed"', 300_000)
    await sleep(20_000)
    return `Write-VolumeCache ${String(done.stdout).trim()} ${done.status}, then 20 s`
  }
  spawnSync('sync')
  await sleep(20_000)
  return 'sync, then 20 s'
}

// ---- one launch
function launch(exe, label) {
  rmSync(join(DATA, 'logs'), { recursive: true, force: true })
  const began = Date.now()
  const child = spawn(exe, [`--user-data-dir=${DATA}`, `--remote-debugging-port=${PORT}`], {
    env: { ...process.env, BROCREW_QA: '1', BROCREW_SKIP_UPDATE_CHECK: '1' },
    stdio: 'ignore',
  })
  const run = { label, began, child, exitedAt: null, code: null }
  child.on('exit', (code) => {
    run.exitedAt = Date.now()
    run.code = code
  })
  say('launched', label, 'pid', child.pid)
  return run
}
function askToClose(pid) {
  if (!WIN) return 0
  const script = `$source = @'
using System; using System.Text; using System.Runtime.InteropServices;
public class Wins {
  public delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  public static int Close(uint wanted) {
    int n = 0;
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pid == wanted) {
        var kind = new StringBuilder(256); GetClassName(h, kind, 256);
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
const taskkill = (pid) =>
  WIN
    ? spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 60_000 })
    : spawnSync('kill', ['-9', String(pid)])
async function quit(run) {
  const began = Date.now()
  let asked = 0
  if (WIN) {
    await until(() => {
      asked = askToClose(run.child.pid)
      return asked > 0 || run.exitedAt !== null
    }, 30_000, 250)
  } else {
    try {
      const version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(3000) })).json()
      const socket = new WebSocket(version.webSocketDebuggerUrl)
      await new Promise((resolve) => {
        socket.onopen = () => {
          socket.send(JSON.stringify({ id: 1, method: 'Browser.close' }))
          setTimeout(resolve, 500)
        }
        socket.onerror = resolve
      })
      asked = 1
    } catch {
      // fall through to the kill below
    }
  }
  const gone = await until(() => run.exitedAt !== null, 120_000, 200)
  if (gone === null) taskkill(run.child.pid)
  await sleep(1500)
  return { windowsAsked: asked, exited: gone !== null, secondsToExit: seconds((run.exitedAt ?? Date.now()) - began) }
}

/**
 * Starts a build over the live data folder and watches it: the first page, the list, the first moment something
 * can be typed, then for `watchSeconds` a probe of how fast the window answers and what typing costs.
 */
async function startAndWatch(exe, label, watchSeconds, pictures = false) {
  const run = launch(exe, label)
  const shotsTaken = new Set()
  const facts = {
    label,
    secondsToFirstPage: null,
    secondsToList: null,
    secondsToTypeable: null,
    secondsToOpenedAndTypeable: null,
    firstScreen: null,
    secondsToFirstListEnd: null,
    updatingSeconds: null,
    items: null,
    answers: [],
    typing: [],
    probes: 0,
  }
  let page = null
  let updatingFrom = null
  let updatingTo = null
  let opened = null
  const typingAt = new Set()
  const end = Date.now() + watchSeconds * 1000
  const hardEnd = Date.now() + 1_800_000
  while (run.exitedAt === null && Date.now() < hardEnd) {
    const offset = (Date.now() - run.began) / 1000
    if (page === null) {
      const found = (await pagesNow())[0]
      if (found !== undefined) {
        page = new Page(found.webSocketDebuggerUrl)
        try {
          await page.open()
          facts.secondsToFirstPage = seconds(Date.now() - run.began)
        } catch {
          page = null
        }
      }
    }
    if (page !== null && pictures) {
      for (const at of [2, 5, 10, 20, 45, 90]) {
        if (offset >= at && !shotsTaken.has(at)) {
          shotsTaken.add(at)
          const png = await page.call('Page.captureScreenshot', { format: 'png' })
          if (png.result?.data) writeFileSync(join(OUT, `${SIZE}-${label}-${at}s.png`), Buffer.from(png.result.data, 'base64'))
        }
      }
    }
    if (page !== null) {
      const asked = performance.now()
      const answer = await page.call('Runtime.evaluate', { expression: PROBE, returnByValue: true }, 30_000)
      const took = performance.now() - asked
      const value = answer.result?.result?.value
      if (value !== undefined) {
        facts.probes++
        facts.answers.push([Math.round(offset * 10) / 10, Math.round(took)])
        if (value.updating && updatingFrom === null) updatingFrom = offset
        if (value.updating) updatingTo = offset
        facts.items = value.items
        if (value.items > 0 && facts.secondsToList === null) facts.secondsToList = seconds(Date.now() - run.began)
        if (value.anyInput && facts.secondsToTypeable === null) facts.secondsToTypeable = seconds(Date.now() - run.began)
        if (facts.firstScreen === null && value.items > 0) facts.firstScreen = { body: value.body, cy: value.cy }
        if (value.items > 0 && facts.secondsToList !== null && opened === null && Date.now() - run.began > (facts.secondsToList + 2) * 1000) {
          const clicked = await page.call('Runtime.evaluate', { expression: OPEN_FIRST, returnByValue: true })
          opened = clicked.result?.result?.value === true ? Date.now() : -1
        }
        if (value.typeable && opened > 0 && facts.secondsToOpenedAndTypeable === null) facts.secondsToOpenedAndTypeable = seconds(Date.now() - run.began)
        for (const at of [typingAt.size === 0 && value.typeable ? 0 : null, 15, 30, 60, 100]) {
          if (at === null || typingAt.has(at) || offset < at || !value.typeable) continue
          typingAt.add(at)
          const focus = await page.call('Runtime.evaluate', { expression: TYPE_PROBE, returnByValue: true, awaitPromise: true })
          if (focus.result?.result?.value?.ok) {
            const began = performance.now()
            await page.call('Input.insertText', { text: 'k' })
            const shown = await page.call('Runtime.evaluate', { expression: AFTER_TYPING, returnByValue: true, awaitPromise: true })
            facts.typing.push([at, Math.round(performance.now() - began), shown.result?.result?.value?.shown === true])
            await page.call('Runtime.evaluate', { expression: CLEAR_TYPED, returnByValue: true })
          }
        }
      }
    }
    if (facts.secondsToFirstListEnd === null) {
      const done = logLines().filter((line) => /first-list end/.test(line)).at(-1)
      if (done !== undefined) facts.secondsToFirstListEnd = seconds(stampOf(done) - run.began)
    }
    if (Date.now() > end && facts.secondsToFirstListEnd !== null && (facts.secondsToTypeable !== null || Date.now() > end + 20_000)) break
    await sleep(250)
  }
  facts.updatingSeconds = updatingFrom === null ? null : [Math.round(updatingFrom * 10) / 10, Math.round(updatingTo * 10) / 10]
  const within = (low, high) => facts.answers.filter(([at]) => at >= low && at < high).map(([, ms]) => ms)
  const part = (list) => ({ n: list.length, medianMs: median(list), p95Ms: percentile(list, 0.95), maxMs: list.length ? Math.max(...list) : null })
  facts.answerTimes = { upTo30s: part(within(0, 30)), s30to120: part(within(30, 120)), all: part(facts.answers.map(([, ms]) => ms)) }
  delete facts.answers
  facts.indexesBuilt = builtCount()
  facts.stalls = stallsSince()
  facts.timeline = timelineOf(run.began)
  facts.problems = problemsInTheLog()
  page?.close()
  facts.quit = await quit(run)
  say('start', label, JSON.stringify({ ...facts, timeline: undefined, problems: facts.problems.length }))
  return facts
}
const keepLog = (label) => {
  try {
    if (existsSync(LOG)) cpSync(LOG, join(OUT, `log-${SIZE}-${label}.log`))
  } catch {
    // evidence only
  }
}

// ---- the phases
async function prepare() {
  const old = keepBuild(OLD, 'old')
  summary.old = { ...old, version: versionOf(old) }
  rmSync(DATA, { recursive: true, force: true })
  mkdirSync(DATA, { recursive: true })
  summary.oldFirstStart = await startAndWatch(old.exe, 'old-writes-its-workspace', 5)
  keepLog('old-writes')
  summary.afterOldFirst = tablesAndIndexes()
  say('0.2.82 wrote', JSON.stringify(summary.afterOldFirst))
  save()
}
async function seal() {
  // The made-up conversations are in; the old build opens the filled data once, as it would open a person's.
  summary.afterFill = tablesAndIndexes()
  say('filled', JSON.stringify(summary.afterFill))
  summary.oldOpensFilled = await startAndWatch(summary.old.exe, 'old-opens-the-filled-data', 5)
  keepLog('old-opens-filled')
  summary.d0 = tablesAndIndexes()
  summary.d0Copy = { seconds: copyFolder(DATA, D0), megabytes: Math.round(folderSize(D0) / 1e6) }
  say('d0 kept', JSON.stringify(summary.d0Copy), JSON.stringify(summary.d0))
  save()
}
async function trials() {
  const next = keepBuild(NEW, 'new')
  summary.new = { ...next, version: versionOf(next) }
  summary.oldBuild = { ...summary.old }
  const builds = { old: summary.old, new: summary.new }
  const order = []
  for (const condition of CONDITIONS)
    for (let rep = 1; rep <= REPS; rep++)
      order.push(...(rep % 2 === 1 ? ['old', 'new'] : ['new', 'old']).map((kind) => [condition, rep, kind]))
  for (const [condition, rep, kind] of order) {
    const trial = { condition, rep, kind, copySeconds: copyFolder(D0, DATA) }
    rmSync(join(DATA, 'logs'), { recursive: true, force: true })
    trial.before = tablesAndIndexes(true)
    trial.cache = condition === 'cold' ? coldCache() : condition === 'settled' ? await settled() : 'as the copy left it'
    const label = `${condition}-${kind}-rep${rep}`
    trial.first = await startAndWatch(builds[kind].exe, `${label}-first`, WATCH, rep === 1)
    keepLog(`${label}-first`)
    trial.afterFirst = tablesAndIndexes()
    if (kind === 'new') {
      await sleep(2000)
      trial.second = await startAndWatch(builds[kind].exe, `${label}-second`, 30)
      keepLog(`${label}-second`)
      trial.afterSecond = tablesAndIndexes()
    }
    summary.trials.push(trial)
    save()
  }
  rmSync(DATA, { recursive: true, force: true })
}

try {
  if (PHASE === 'prepare') await prepare()
  else if (PHASE === 'seal') await seal()
  else if (PHASE === 'trials') await trials()
  else throw new Error('--phase prepare|seal|trials')
} catch (error) {
  say('FAILED', String(error?.stack ?? error))
  summary.failed = String(error?.stack ?? error)
  save()
  process.exitCode = 1
}
