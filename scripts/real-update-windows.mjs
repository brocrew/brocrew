// Scratch (never merged): the real update of the installed old build, on a hosted Windows machine, started
// before the new release is published. It installs the old build, starts it on made-up data with its
// own update feed, asks it to look for an update every minute, and when the release is there lets the
// app download it and restart itself as a person's "Restart" would; then it watches what comes back.
//   --old <installer> --base <folder> --out <folder> --hours <how long to wait for the release> --dry
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at < 0 ? fallback : process.argv[at + 1]
}
const OLD = arg('old')
const OUT = arg('out')
const BASE = arg('base')
const HOURS = Number(arg('hours', '5'))
const DRY = process.argv.includes('--dry')
const PORT = 9447
const DATA = join(BASE, 'data')
const LOG = join(DATA, 'logs', 'brocrew.log')
mkdirSync(OUT, { recursive: true })
const summary = { dry: DRY, polls: [], notes: [] }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const say = (...p) => {
  const line = `[${new Date().toISOString()}] ${p.join(' ')}`
  console.log(line)
  appendFileSync(join(OUT, 'run.log'), `${line}\n`)
}
const save = () => writeFileSync(join(OUT, 'summary.json'), JSON.stringify(summary, null, 1))
const ps = (script) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 120_000, windowsHide: true })
const logLines = () => (existsSync(LOG) ? readFileSync(LOG, 'utf8').split(/\r?\n/) : [])
const rows = (json) => {
  const t = String(json ?? '').trim()
  if (t === '') return []
  const v = JSON.parse(t)
  return Array.isArray(v) ? v : [v]
}
function installedVersion() {
  const script = "$k='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'; $r=@(Get-ChildItem $k | ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.DisplayName -like 'BroCrew*' } | Select-Object DisplayName,DisplayVersion,InstallLocation,UninstallString); ConvertTo-Json -Compress -InputObject $r"
  return rows(ps(script).stdout)
}
function mains() {
  const out = ps("Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '*\\Programs\\*BroCrew*' } | Select-Object ProcessId,CommandLine,ExecutablePath | ConvertTo-Json -Compress").stdout
  return rows(out).filter((r) => !String(r.CommandLine ?? '').includes('--type='))
}
/** What the data holds, so that the update can be shown to have left it whole. */
function counts(label, check = false) {
  const db = new DatabaseSync(join(DATA, 'brobot2.sqlite'), { readOnly: true })
  try {
    const one = (sql) => Number(Object.values(db.prepare(sql).get())[0])
    const facts = { label, conversations: one('SELECT count(*) FROM provider_session'), events: one('SELECT count(*) FROM events'), turns: one('SELECT count(*) FROM turn') }
    if (check) facts.quickCheck = db.prepare('PRAGMA quick_check').all().map((row) => Object.values(row)[0]).join(';')
    say('data', JSON.stringify(facts))
    return facts
  } finally {
    db.close()
  }
}
function desktopShot(label) {
  const path = join(OUT, `${label}.png`)
  ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.SystemInformation]::VirtualScreen; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $bmp.Save('${path}')`)
}
async function page() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(3000) })
    return (await r.json()).find((p) => p.type === 'page' && !p.url.includes('recovery')) ?? null
  } catch {
    return null
  }
}
function evaluate(url, expression) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    const t = setTimeout(() => { ws.close(); reject(new Error('timed out')) }, 60_000)
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
    ws.onmessage = (m) => { const b = JSON.parse(m.data); if (b.id === 1) { clearTimeout(t); ws.close(); resolve(b.result?.result?.value ?? b.result) } }
    ws.onerror = () => { clearTimeout(t); reject(new Error('ws error')) }
  })
}

async function main() {
  const install = spawnSync(OLD, ['/S'], { timeout: 900_000, windowsHide: true })
  const entries = installedVersion()
  say('old installed', install.status, JSON.stringify(entries))
  const uninstaller = /^"([^"]+)"/.exec(String(entries[0]?.UninstallString ?? ''))?.[1]
  const folder = entries[0]?.InstallLocation?.replace(/[\\/]+$/, '') ?? (uninstaller === undefined ? join(process.env.LOCALAPPDATA ?? '', 'Programs', 'BroCrew') : uninstaller.replace(/[\\/][^\\/]+$/, ''))
  const exe = join(folder, 'BroCrew.exe')
  summary.old = { exit: install.status, entries }
  // The real feed: no QA flag and no skip of the update check.
  const env = { ...process.env }
  delete env.BROCREW_QA
  delete env.BROCREW_SKIP_UPDATE_CHECK
  summary.dataBefore = counts('before the old build starts')
  const child = spawn(exe, [`--user-data-dir=${DATA}`, `--remote-debugging-port=${PORT}`], { env, stdio: 'ignore' })
  let exited = false
  child.on('exit', () => { exited = true })
  const win = await (async () => { for (let i = 0; i < 120; i++) { const p = await page(); if (p) return p; await sleep(1000) } return null })()
  if (win === null) {
    summary.notes.push('the old build gave no debugging page without the QA flag; watching by log and processes only')
    desktopShot('old-started')
  }
  const end = Date.now() + HOURS * 3600_000
  let kind = null
  for (;;) {
    const p = await page()
    if (p !== null) {
      try {
        const snap = await evaluate(p.webSocketDebuggerUrl, 'window.api.updates.checkNow()')
        kind = snap?.state?.kind ?? JSON.stringify(snap).slice(0, 120)
        summary.polls.push([new Date().toISOString(), kind, snap?.state?.version ?? null])
        say('update state', kind, snap?.state?.version ?? '')
      } catch (error) {
        say('poll failed', String(error))
      }
    }
    save()
    if (DRY || kind === 'available' || kind === 'ready' || kind === 'downloading' || kind === 'waiting-to-restart') break
    if (Date.now() > end) { summary.notes.push('the release did not come in time'); return }
    await sleep(60_000)
  }
  if (DRY) { desktopShot('dry-end'); summary.dataNow = counts('dry run, data as it is', true); return }
  const p = await page()
  if (kind === 'available') await evaluate(p.webSocketDebuggerUrl, 'window.api.updates.download()')
  const downloadStart = Date.now()
  for (let i = 0; i < 600; i++) {
    const q = await page()
    const snap = q === null ? null : await evaluate(q.webSocketDebuggerUrl, 'window.api.updates.read()').catch(() => null)
    kind = snap?.state?.kind ?? kind
    if (kind === 'ready') break
    await sleep(2000)
  }
  summary.downloadSeconds = Math.round((Date.now() - downloadStart) / 100) / 10
  summary.readyKind = kind
  say('ready after', summary.downloadSeconds, 's', kind)
  desktopShot('ready')
  const before = mains().length
  const q = await page()
  const restartAt = Date.now()
  const asked = await evaluate(q.webSocketDebuggerUrl, 'window.api.updates.restartWhenQuiet()').catch((e) => say('restartWhenQuiet', String(e)))
  say('restart when quiet asked', JSON.stringify(asked ?? null).slice(0, 200))
  // What the update and the processes look like in the two minutes after the ask.
  summary.afterAsk = []
  for (let i = 0; i < 24; i++) {
    await sleep(5000)
    const qq = await page()
    const snap = qq === null ? null : await evaluate(qq.webSocketDebuggerUrl, 'window.api.updates.read()').catch((e) => String(e))
    const names = spawnSync('powershell', ['-NoProfile', '-Command', "Get-Process | Where-Object { $_.ProcessName -match 'BroCrew|Setup|Update|nsis|Squirrel' } | ForEach-Object { $_.ProcessName + ':' + $_.Id } | Out-String"], { encoding: 'utf8', windowsHide: true }).stdout?.replace(/\s+/g, ' ').slice(0, 300)
    const row = { at: (i + 1) * 5, state: typeof snap === 'string' ? snap.slice(0, 160) : JSON.stringify(snap?.state ?? snap).slice(0, 200), page: qq !== null, processes: names, installed: installedVersion()[0]?.DisplayVersion ?? null }
    summary.afterAsk.push(row)
    say('after ask', JSON.stringify(row))
    if (i === 1 || i === 5 || i === 11) desktopShot(`after-ask-${(i + 1) * 5}s`)
  }
  let back = null
  for (let i = 0; i < 300 && back === null; i++) {
    await sleep(1000)
    const now = installedVersion()[0]?.DisplayVersion
    const m = mains()
    if (now && now !== entries[0]?.DisplayVersion && m.length > 0 && !m.some((r) => r.ProcessId === child.pid)) back = { secondsUntilBack: Math.round((Date.now() - restartAt) / 100) / 10, version: now }
  }
  if (back === null) {
    // The restart did not take it over: end the app as a person does (the window's close, no force), which is when a downloaded update installs.
    summary.notes.push('the restart asked for did not take it over; ending the app as a person would')
    for (const row of mains()) spawnSync('taskkill', ['/PID', String(row.ProcessId), '/T'], { windowsHide: true })
    const quitAt = Date.now()
    for (let i = 0; i < 90 && back === null; i++) {
      await sleep(2000)
      const now = installedVersion()[0]?.DisplayVersion
      say('after a quit', i * 2, 's', String(now), String(mains().length))
      if (now && now !== entries[0]?.DisplayVersion) back = { afterAQuit: true, secondsUntilInstalled: Math.round((Date.now() - quitAt) / 100) / 10, version: now }
    }
    summary.afterAQuitInstalled = back
  }
  summary.cameBack = back
  desktopShot('came-back-5s'); await sleep(55_000)
  summary.mainProcessesAfterAMinute = mains().length
  summary.launchesInTheLog = new Set(logLines().map((l) => /launch: '([^']+)'/.exec(l)?.[1]).filter(Boolean)).size
  summary.mainsBefore = before
  summary.oldExited = exited
  desktopShot('came-back-60s')
  summary.dataAfter = counts('a minute after the new build came back')
  for (const row of mains()) spawnSync('taskkill', ['/PID', String(row.ProcessId), '/T'], { windowsHide: true })
  await sleep(8000)
  for (const row of mains()) spawnSync('taskkill', ['/PID', String(row.ProcessId), '/T', '/F'], { windowsHide: true })
  summary.dataAtTheEnd = counts('after the new build is closed', true)
  summary.dataKept = ['conversations', 'turns'].every((key) => summary.dataAfter[key] >= summary.dataBefore[key]) && summary.dataAfter.events >= summary.dataBefore.events
  say('after', JSON.stringify(summary.cameBack), summary.mainProcessesAfterAMinute)
  if (summary.cameBack === null) { summary.notes.push('FAILED: the app did not come back as the new version'); process.exitCode = 1 }
  else if (summary.cameBack.afterAQuit === true) { summary.notes.push('FAILED: the restart asked for did not take it over; it installed only when the app was ended'); process.exitCode = 1 }
}
main()
  .catch((e) => { summary.notes.push(String(e?.stack ?? e)); say('FAILED', String(e?.stack ?? e)); process.exitCode = 1 })
  .finally(() => {
    save()
    // The app this run started must not keep the run alive: end what is left of BroCrew, and leave.
    for (const row of mains()) spawnSync('taskkill', ['/PID', String(row.ProcessId), '/T', '/F'], { windowsHide: true })
    process.exit(process.exitCode ?? 0)
  })
