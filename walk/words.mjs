// Scratch (never merged). What the window says after "Restart to update", on a hosted Windows machine,
// for one install of one build. The same installer is offered to itself as the next version.
//   node walk/words.mjs --installer FILE --kind per-user|all-users --label before|after --evidence DIR
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
const SRC = resolve('src', 'scripts')
const lib = (name) => import(`file:///${join(SRC, name).replaceAll('\\', '/')}`)
const { offeredAgain, startControlledTransport } = await lib('mac-signed-upgrade-transport.mjs')
const { aRecord, aScriptedModel, attach, codexConfigFor, menuSays, openTheUpdatesMenu, press, screenshot, sleep, theAppsEnvironment, until } = await lib('lib/update-rehearsal-app.mjs')
const { makeData } = await lib('lib/update-rehearsal-data.mjs')
const { broBotEntries, installFolderOf, rowsOf } = await lib('lib/windows-update-test.mjs')
const { pictureOfTheScreen, powershell } = await lib('lib/windows-screen.mjs')
const { readUpdateFile } = await lib('release-check.mjs')

const { values } = parseArgs({ options: { installer: { type: 'string' }, kind: { type: 'string' }, label: { type: 'string' }, evidence: { type: 'string' }, lock: { type: 'boolean' } } })
const results = resolve(values.evidence)
mkdirSync(results, { recursive: true })
const record = aRecord(results, 'update-words')
const { say, must, fail, keep } = record
const PORT = 9339
const VERSION = '0.2.99'

// the release folder the stand-in serves: this installer, named and described as a release
const dir = resolve('release')
mkdirSync(dir, { recursive: true })
const installerName = `BroCrew-Setup-${VERSION}-x64.exe`
copyFileSync(values.installer, join(dir, installerName))
const sha = createHash('sha512').update(readFileSync(join(dir, installerName))).digest('base64')
const size = statSync(join(dir, installerName)).size
const manifest = `version: ${VERSION}\nfiles:\n  - url: ${installerName}\n    sha512: ${sha}\n    size: ${size}\npath: ${installerName}\nsha512: ${sha}\nreleaseDate: '2026-12-25T00:00:00.000Z'\n`
writeFileSync(join(dir, 'latest.yml'), manifest)
const release = { directory: dir, manifest, version: VERSION, installer: installerName, names: ['latest.yml', installerName] }

const apps = () => broBotEntries(rowsOf(powershell(`$rows = foreach ($key in 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall') { if (Test-Path $key) { Get-ChildItem $key | ForEach-Object { Get-ItemProperty $_.PSPath } } }; $rows | Where-Object { $_.DisplayName -like 'BroCrew*' } | Select-Object DisplayName,DisplayVersion,InstallLocation,UninstallString | ConvertTo-Json -Compress`)))
const running = () => rowsOf(powershell(`Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'BroCrew*' } | Select-Object ProcessId,Name,ExecutablePath,@{n='Created';e={$_.CreationDate.ToUniversalTime().ToString('o')}} | ConvertTo-Json -Compress`))

const dataFolder = join(process.env.APPDATA, '@brobot2', 'desktop')
let standIn = null, model = null, exitCode = 1
const summary = { label: values.label, kind: values.kind, said: {} }
try {
  const args = values.kind === 'all-users' ? ['/S', '/allusers'] : ['/S']
  const install = spawnSync(join(dir, installerName), args, { timeout: 420_000, windowsHide: true })
  const entries = apps()
  must(install.status === 0 && entries.length === 1, `installed (${String(install.status)}): ${JSON.stringify(entries)}`)
  const installDir = installFolderOf(entries[0])
  const exe = join(installDir, 'BroCrew.exe')
  summary.exe = exe
  say(`installed at ${exe}`)
  // A release build carries the place it looks for updates; a CI build does not, so it is written as the release writes it.
  const feed = join(installDir, 'resources', 'app-update.yml')
  if (!existsSync(feed)) writeFileSync(feed, 'provider: github\nowner: brocrew\nrepo: brocrew\n')
  say(`resources/app-update.yml: ${readFileSync(feed, 'utf8').replace(/\n/g, ' | ')}`)
  powershell(`New-NetFirewallRule -DisplayName 'words check' -Direction Outbound -Action Block -Program '${exe}' | Out-Null`)
  standIn = await startControlledTransport({ folder: results, initial: release, closed: true })
  model = await aScriptedModel('never-held', record.stamp)
  const codexHome = join(dataFolder, 'provider-homes', 'default', 'brobot', 'codex')
  mkdirSync(codexHome, { recursive: true })
  writeFileSync(join(codexHome, 'config.toml'), codexConfigFor(model.port))
  const fd = openSync(join(results, 'app.log'), 'a')
  const child = spawn(exe, [`--user-data-dir=${dataFolder}`, `--remote-debugging-port=${String(PORT)}`, `--proxy-server=${standIn.address}`, `--ignore-certificate-errors-spki-list=${standIn.spki}`], { stdio: ['ignore', fd, fd], env: theAppsEnvironment() })
  closeSync(fd)
  const cdp = await attach(PORT)
  globalThis.theCdp = cdp
  await makeData(cdp, { say, connectionId: 'codex:api-key' })
  await openTheUpdatesMenu(cdp)
  must(Boolean(await until(async () => /^Up to date/.test((await menuSays(cdp)).said ?? ''), 150_000)), 'its own look finds nothing newer')
  standIn.switchTo(offeredAgain(release))
  await press(cdp, '[data-cy="updates-check"]')
  must(Boolean(await until(async () => (await menuSays(cdp)).kind === 'available', 120_000)), 'finds the next version')
  await press(cdp, '[data-cy="updates-download"]')
  const ready = await until(async () => { const s = await menuSays(cdp); return s.kind === 'ready' || s.kind === 'error' ? s : null }, 300_000, 2_000)
  summary.ready = ready
  must(ready?.kind === 'ready', `downloaded: ${JSON.stringify(ready)}`)
  await screenshot(cdp, join(results, '1-ready.png'))
  // the press, and then what the window says until it is gone
  const seen = new Map()
  const watch = async () => {
    try {
      const got = await cdp.evaluate(`return JSON.stringify({ menu: document.querySelector('[data-cy="updates-comes-back"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null, shade: document.querySelector('[data-cy="closing-shade"]')?.innerText?.replace(/\\s+/g, ' ').trim() ?? null })`)
      for (const [where, text] of Object.entries(JSON.parse(got))) if (text && !seen.has(`${where}: ${text}`)) { seen.set(`${where}: ${text}`, Date.now()); say(`${where} says: ${text}`) }
      return true
    } catch { return false }
  }
  let holder = null
  if (values.lock) {
    // Something else holds the database's write lock: the app's last save of unsent drafts cannot be written.
    const db = join(dataFolder, 'brobot2.sqlite')
    holder = spawn('python', ['-c', `import sqlite3,time\nc=sqlite3.connect(r'${db}', timeout=0, isolation_level=None)\nc.execute('BEGIN IMMEDIATE')\nprint('locked', flush=True)\ntime.sleep(300)`], { stdio: ['ignore', 'pipe', 'inherit'] })
    await new Promise((done) => holder.stdout.once('data', done))
    say('the database is locked by another program')
    // A change to the unsent draft that the lock keeps from being written before the quit.
    await press(cdp, '[data-cy="prompt-input"]')
    await cdp.send('Input.insertText', { text: ' one more word, typed after the lock' })
    await openTheUpdatesMenu(cdp)
  }
  const pressedAt = Date.now()
  await press(cdp, '[data-cy="updates-restart"]')
  let shot = 0
  while (Date.now() - pressedAt < 60_000) {
    const alive = await watch()
    if (!alive) break
    if (shot < 2 && seen.size > 0 && [...seen.keys()].some((k) => k.startsWith('shade'))) { shot += 1; try { await screenshot(cdp, join(results, `2-shade-${String(shot)}.png`)) } catch {} }
    await sleep(150)
  }
  summary.said = [...seen.entries()].map(([text, at]) => ({ text, after_ms: at - pressedAt }))
  // after it closed: does BroCrew come back by itself, or does an installer show?
  const baseline = new Set(rowsOf(powershell(`Get-Process | Select-Object -ExpandProperty ProcessName | Sort-Object -Unique | ConvertTo-Json -Compress`)).map(String))
  const whoami = powershell('whoami /groups | Select-String "Mandatory Label" | ForEach-Object { $_.Line.Trim() }')
  say(`integrity: ${String(whoami).trim()}`)
  const seenRunning = []
  const newNames = new Set()
  const shotsAt = new Set([8, 20, 45, 90, 150])
  for (let t = 2; t <= 180; t += 2) {
    await sleep(Math.max(0, pressedAt + t * 1000 - Date.now()))
    const names = rowsOf(powershell(`Get-Process | Select-Object -ExpandProperty ProcessName | Sort-Object -Unique | ConvertTo-Json -Compress`)).map(String)
    for (const name of names) if (!baseline.has(name) && !newNames.has(name)) { newNames.add(name); say(`at ${String(t)} s a new program name: ${name}`) }
    const mine = rowsOf(powershell(`Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'BroCrew*' } | Select-Object -ExpandProperty Name | ConvertTo-Json -Compress`)).map(String)
    if (t % 10 === 0 || t <= 20) { seenRunning.push({ at_s: t, running: mine, version: apps()[0]?.DisplayVersion ?? null }); say(`at ${String(t)} s: ${JSON.stringify(mine)} installed ${String(apps()[0]?.DisplayVersion)}`) }
    if ([...shotsAt].some((x) => t >= x && t < x + 2)) try { pictureOfTheScreen(join(results, `3-screen-${String(t)}s.png`)) } catch (error) { say(`no picture: ${String(error)}`) }
  }
  summary.newNames = [...newNames]
  summary.running = seenRunning
  if (holder !== null) holder.kill()
  const last = seenRunning.at(-1).running
  summary.cameBackByItself = last.some((name) => /^BroCrew\.exe$/i.test(name))
  summary.installerStillShown = last.some((name) => /Setup/i.test(name))
  exitCode = 0
} catch (error) {
  fail(error.stack ?? String(error))
  try { say(`the menu: ${JSON.stringify(await menuSays(globalThis.theCdp))}`) } catch {}
} finally {
  try { const log = join(dataFolder, 'logs', 'brocrew.log'); if (existsSync(log)) keep('brocrew.log', readFileSync(log, 'utf8')) } catch {}
  keep('summary.json', JSON.stringify(summary, null, 2))
  keep('harness.log', `${record.lines.join('\n')}\n`)
  try { await standIn?.close() } catch {}
  process.exit(exitCode)
}
