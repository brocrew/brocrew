// Scratch (never merged). The Program Files update, repeated: what runs at 15, 45 and 120 s, which version is
// installed at the end, whether BroCrew opens from its icon, whether Windows' permission question stands.
//   node walk/shown.mjs --installer FILE --version X.Y.Z --label NAME --evidence DIR
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
const SRC = resolve('src', 'scripts')
const lib = (name) => import(`file:///${join(SRC, name).replaceAll('\\', '/')}`)
const { offeredAgain, startControlledTransport } = await lib('mac-signed-upgrade-transport.mjs')
const { aRecord, attach, screenshot, sleep, theAppsEnvironment, until } = await lib('lib/update-rehearsal-app.mjs')
const { broBotEntries, installFolderOf, rowsOf } = await lib('lib/windows-update-test.mjs')
const { pictureOfTheScreen, powershell, showsItsWindow } = await lib('lib/windows-screen.mjs')

const { values } = parseArgs({ options: { installer: { type: 'string' }, version: { type: 'string' }, label: { type: 'string' }, evidence: { type: 'string' } } })
const results = resolve(values.evidence)
mkdirSync(results, { recursive: true })
const record = aRecord(results, 'shown-installer')
const { say, must, fail, keep } = record
const PORT = 9339
const dir = resolve('release')
mkdirSync(dir, { recursive: true })
const installerName = `BroCrew-Setup-${values.version}-x64.exe`
copyFileSync(values.installer, join(dir, installerName))
const sha = createHash('sha512').update(readFileSync(join(dir, installerName))).digest('base64')
const manifest = `version: ${values.version}\nfiles:\n  - url: ${installerName}\n    sha512: ${sha}\n    size: ${statSync(join(dir, installerName)).size}\npath: ${installerName}\nsha512: ${sha}\nreleaseDate: '2026-12-25T00:00:00.000Z'\n`
writeFileSync(join(dir, 'latest.yml'), manifest)
const release = { directory: dir, manifest, version: values.version, installer: installerName, names: ['latest.yml', installerName] }

const apps = () => broBotEntries(rowsOf(powershell(`$rows = foreach ($key in 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall') { if (Test-Path $key) { Get-ChildItem $key | ForEach-Object { Get-ItemProperty $_.PSPath } } }; $rows | Where-Object { $_.DisplayName -like 'BroCrew*' } | Select-Object DisplayName,DisplayVersion,InstallLocation,UninstallString | ConvertTo-Json -Compress`)))
const names = () => rowsOf(powershell(`Get-Process | Select-Object -ExpandProperty ProcessName | Sort-Object -Unique | ConvertTo-Json -Compress`)).map(String)
const dataFolder = join(process.env.APPDATA, '@brobot2', 'desktop')
const summary = { label: values.label, samples: {} }
let standIn = null, exitCode = 1
try {
  summary.permission = {
    enableLUA: String(powershell(`(Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System').EnableLUA`)).trim(),
    consentPromptBehaviorAdmin: String(powershell(`(Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System').ConsentPromptBehaviorAdmin`)).trim(),
    integrity: String(powershell('whoami /groups | Select-String "Mandatory Label" | ForEach-Object { $_.Line.Trim() }')).trim().split(/\s{2,}/)[0],
  }
  const install = spawnSync(join(dir, installerName), ['/S', '/allusers'], { timeout: 420_000, windowsHide: true })
  const entries = apps()
  must(install.status === 0 && entries.length === 1, `installed (${String(install.status)}): ${JSON.stringify(entries)}`)
  const installDir = installFolderOf(entries[0])
  const exe = join(installDir, 'BroCrew.exe')
  summary.exe = exe
  summary.installedBefore = entries[0].DisplayVersion
  const feed = join(installDir, 'resources', 'app-update.yml')
  if (!existsSync(feed)) writeFileSync(feed, 'provider: github\nowner: brocrew\nrepo: brocrew\n')
  say(`installed ${String(entries[0].DisplayVersion)} at ${exe}`)
  powershell(`New-NetFirewallRule -DisplayName 'shown check' -Direction Outbound -Action Block -Program '${exe}' | Out-Null`)
  standIn = await startControlledTransport({ folder: results, initial: release, closed: true })
  const fd = openSync(join(results, 'app.log'), 'a')
  const child = spawn(exe, [`--user-data-dir=${dataFolder}`, `--remote-debugging-port=${String(PORT)}`, `--proxy-server=${standIn.address}`, `--ignore-certificate-errors-spki-list=${standIn.spki}`], { stdio: ['ignore', fd, fd], env: theAppsEnvironment() })
  closeSync(fd)
  const cdp = await attach(PORT)
  const state = async () => (await cdp.evaluate('return await window.api.updates.read()')).state
  must(Boolean(await until(async () => ['idle', 'checking'].includes((await state()).kind), 120_000, 2_000)), 'the updates answer')
  await sleep(35_000) // the app's own first look, 30 s after start, finds nothing
  standIn.switchTo(offeredAgain(release))
  await cdp.evaluate('await window.api.updates.checkNow(); return 1')
  must(Boolean(await until(async () => (await state()).kind === 'available', 120_000, 2_000)), 'finds the next version')
  await cdp.evaluate('await window.api.updates.download(); return 1')
  const ready = await until(async () => { const s = await state(); return s.kind === 'ready' || s.kind === 'error' ? s : null }, 300_000, 2_000)
  must(ready?.kind === 'ready', `downloaded: ${JSON.stringify(ready)}`)
  const before = new Set(names())
  const pressedAt = Date.now()
  cdp.evaluate('window.api.updates.restartWhenQuiet().catch(() => 0); return 1').catch(() => {})
  const seenNew = new Set()
  const record15 = new Set([15, 45, 120])
  for (let t = 5; t <= 125; t += 5) {
    await sleep(Math.max(0, pressedAt + t * 1000 - Date.now()))
    const all = names()
    for (const n of all) if (!before.has(n) && !seenNew.has(n)) { seenNew.add(n); say(`at ${String(t)} s a new program name: ${n}`) }
    const mine = rowsOf(powershell(`Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'BroCrew*' } | Select-Object -ExpandProperty Name | ConvertTo-Json -Compress`)).map(String)
    summary.samples[`${String(t)}s`] = { running: mine, uacQuestion: all.includes('consent'), version: apps()[0]?.DisplayVersion ?? null }
    say(`at ${String(t)} s: ${JSON.stringify(mine)} consent.exe ${String(all.includes('consent'))}`)
    if (record15.has(t)) try { pictureOfTheScreen(join(results, `screen-${String(t)}s.png`)) } catch {}
  }
  summary.newNames = [...seenNew]
  summary.events = rowsOf(powershell(`$s = (Get-Date).AddSeconds(-170); Get-WinEvent -FilterHashtable @{LogName='Application'; Level=1,2,3; StartTime=$s} -ErrorAction SilentlyContinue | Select-Object -First 8 ProviderName,Id,@{n='M';e={($_.Message -replace '\\s+',' ').Substring(0,[Math]::Min(160,$_.Message.Length))}} | ConvertTo-Json -Compress`))
  summary.installedAfter = apps()[0]?.DisplayVersion ?? null
  summary.fileVersion = String(powershell(`(Get-Item '${exe}').VersionInfo.FileVersion`)).trim()
  summary.installerStillShown = (summary.samples['120s']?.running ?? []).some((n) => /Setup/i.test(n))
  // from its icon
  const lnk = String(powershell(`Get-ChildItem -Path "$env:PUBLIC\\Desktop","$env:USERPROFILE\\Desktop","$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs","$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs" -Filter 'BroCrew*.lnk' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName`)).trim()
  summary.icon = lnk || null
  if (lnk) {
    powershell(`Start-Process -FilePath '${lnk.replace(/'/g, "''")}'`)
    const opened = await until(() => rowsOf(powershell(`Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'BroCrew.exe' } | Select-Object ProcessId | ConvertTo-Json -Compress`)).map((r) => r.ProcessId).length > 0, 60_000, 3_000)
    await sleep(20_000)
    const main = rowsOf(powershell(`Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'BroCrew.exe' -and $_.CommandLine -notmatch '--type=' } | Select-Object ProcessId | ConvertTo-Json -Compress`))
    summary.openedFromIcon = Boolean(opened) && main.length > 0 && main.some((r) => showsItsWindow(r.ProcessId))
    try { pictureOfTheScreen(join(results, 'screen-after-icon.png')) } catch {}
  } else summary.openedFromIcon = 'no icon found'
  exitCode = 0
} catch (error) {
  fail(error.stack ?? String(error))
} finally {
  keep('summary.json', JSON.stringify(summary, null, 2))
  keep('harness.log', `${record.lines.join('\n')}\n`)
  try { await standIn?.close() } catch {}
  process.exit(exitCode)
}
