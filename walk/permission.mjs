// Scratch (never merged). The update on a Program Files install when the person cannot or does not allow the permission question.
//   node walk/permission.mjs --installer FILE --version X --mode standard-deny|admin-no|admin-yes --evidence DIR
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
// Windows PowerShell started from pwsh 7 inherits its module path and cannot load its own modules.
delete process.env.PSModulePath
const SRC = resolve('src', 'scripts')
const lib = (name) => import(`file:///${join(SRC, name).replaceAll('\\', '/')}`)
const { offeredAgain, startControlledTransport } = await lib('mac-signed-upgrade-transport.mjs')
const { aRecord, attach, sleep, until } = await lib('lib/update-rehearsal-app.mjs')
const { broBotEntries, installFolderOf, rowsOf } = await lib('lib/windows-update-test.mjs')
const { pictureOfTheScreen, powershell } = await lib('lib/windows-screen.mjs')

const { values } = parseArgs({ options: { installer: { type: 'string' }, version: { type: 'string' }, mode: { type: 'string' }, evidence: { type: 'string' } } })
const results = resolve(values.evidence)
mkdirSync(results, { recursive: true })
const record = aRecord(results, 'permission')
const { say, must, fail, keep } = record
const PORT = 9339
const mode = values.mode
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
const uia = (extra = '') => {
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve('walk', 'uia.ps1'), ...extra.split('|').filter(Boolean)], { encoding: 'utf8', timeout: 60_000 })
  try { const j = JSON.parse(r.stdout || '[]'); return Array.isArray(j) ? j : [j] } catch { return [] }
}
const pw = `Tt1!${randomBytes(6).toString('hex')}`
const asTester = (file, args) => {
  const script = `$sec = ConvertTo-SecureString '${pw}' -AsPlainText -Force; $cred = New-Object System.Management.Automation.PSCredential('.\\tester', $sec); $p = Start-Process -FilePath '${file}' -ArgumentList @(${args.map((a) => `'${a.replace(/'/g, "''")}'`).join(',')}) -Credential $cred -LoadUserProfile -PassThru; $p.Id`
  return String(powershell(script)).trim()
}
const summary = { mode, steps: [] }
let standIn = null, exitCode = 1
try {
  const sys = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System'
  powershell(`New-LocalUser -Name tester -Password (ConvertTo-SecureString '${pw}' -AsPlainText -Force) -PasswordNeverExpires | Out-Null; Add-LocalGroupMember -Group Users -Member tester; ` + (mode === 'standard-deny' ? '' : 'Add-LocalGroupMember -Group Administrators -Member tester; '))
  if (mode === 'standard-deny') powershell(`Set-ItemProperty '${sys}' -Name ConsentPromptBehaviorUser -Value 0 -Type DWord`)
  else powershell(`Set-ItemProperty '${sys}' -Name ConsentPromptBehaviorAdmin -Value 4 -Type DWord; Set-ItemProperty '${sys}' -Name PromptOnSecureDesktop -Value 0 -Type DWord`)
  summary.policy = String(powershell(`Get-ItemProperty '${sys}' | Select-Object EnableLUA,ConsentPromptBehaviorAdmin,ConsentPromptBehaviorUser,PromptOnSecureDesktop | ConvertTo-Json -Compress`)).trim()
  summary.testerGroups = String(powershell(`Get-LocalGroup | Where-Object { (Get-LocalGroupMember -Group $_.Name -ErrorAction SilentlyContinue | Where-Object Name -like '*\\tester') } | Select-Object -ExpandProperty Name | ConvertTo-Json -Compress`)).trim()
  say(`policy ${summary.policy}; ${summary.testerGroups}`)
  const install = spawnSync(join(dir, installerName), ['/S', '/allusers'], { timeout: 420_000, windowsHide: true })
  const entries = apps()
  must(install.status === 0 && entries.length === 1, `installed (${String(install.status)}): ${JSON.stringify(entries)}`)
  const installDir = installFolderOf(entries[0])
  const exe = join(installDir, 'BroCrew.exe')
  const feed = join(installDir, 'resources', 'app-update.yml')
  if (!existsSync(feed)) writeFileSync(feed, 'provider: github\nowner: brocrew\nrepo: brocrew\n')
  summary.installedBefore = entries[0].DisplayVersion
  standIn = await startControlledTransport({ folder: results, initial: release, closed: true })
  powershell('Set-NetFirewallProfile -Profile Domain,Public,Private -Enabled False')
  const probe = join(results, 'curl-as-tester.txt')
  summary.curlAsTester = (() => {
    try {
      asTester('cmd.exe', ['/c', `curl.exe -sk -m 20 -x ${standIn.address} -o NUL -w %{http_code} https://api.github.com/repos/brocrew/brocrew/releases/latest > "C:\\Users\\Public\\curl-as-tester.txt" 2>&1`])
      return 'started'
    } catch (error) { return String(error).slice(0, 200) }
  })()
  await sleep(15_000)
  summary.curlAsTesterResult = existsSync('C:\\Users\\Public\\curl-as-tester.txt') ? readFileSync('C:\\Users\\Public\\curl-as-tester.txt', 'utf8').slice(0, 200) : 'no file'
  say(`curl as tester through the stand-in: ${summary.curlAsTesterResult}`)
  const data = 'C:\\Users\\tester\\AppData\\Roaming\\@brobot2\\desktop'
  const flags = [`--user-data-dir=${data}`, `--remote-debugging-port=${String(PORT)}`, `--proxy-server=${standIn.address}`, `--ignore-certificate-errors-spki-list=${standIn.spki}`]
  const pid = asTester(exe, flags)
  say(`started as tester, pid ${pid}`)
  const cdp = await attach(PORT)
  summary.commandLine = String(powershell(`Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'BroCrew.exe' -and $_.CommandLine -notmatch '--type=' } | Select-Object -First 1 -ExpandProperty CommandLine`)).trim().replace(/spki-list=\S+/, 'spki-list=…')
  summary.owner = String(powershell(`(Get-Process BroCrew | Select-Object -First 1 | ForEach-Object { (Get-CimInstance Win32_Process -Filter "ProcessId=$($_.Id)" | Invoke-CimMethod -MethodName GetOwner).User })`)).trim()
  say(`command line: ${summary.commandLine}; owner ${summary.owner}`)
  const state = async () => (await cdp.evaluate('return await window.api.updates.read()')).state
  const answered = await until(async () => ['idle', 'checking'].includes((await state()).kind), 150_000, 2_000)
  if (!answered) summary.stateWhenStuck = await state().catch((e) => String(e))
  summary.standInRequests = standIn.requests.slice(0, 20)
  must(Boolean(answered), 'the updates answer')
  await sleep(35_000)
  standIn.switchTo(offeredAgain(release))
  await cdp.evaluate('await window.api.updates.checkNow(); return 1')
  must(Boolean(await until(async () => (await state()).kind === 'available', 120_000, 2_000)), 'finds the next version')
  await cdp.evaluate('await window.api.updates.download(); return 1')
  const ready = await until(async () => { const s = await state(); return s.kind === 'ready' || s.kind === 'error' ? s : null }, 300_000, 2_000)
  must(ready?.kind === 'ready', `downloaded: ${JSON.stringify(ready)}`)
  const snap = await cdp.evaluate('return await window.api.updates.read()')
  summary.snapshotInstallerShows = snap.installerShows ?? null
  const pressedAt = Date.now()
  cdp.evaluate('window.api.updates.restartWhenQuiet().catch(() => 0); return 1').catch(() => {})
  let uacDone = false, okDone = false
  const timeline = []
  for (let t = 4; t <= 140; t += 4) {
    await sleep(Math.max(0, pressedAt + t * 1000 - Date.now()))
    const wins = uia(uacDone ? '' : (mode === 'admin-no' ? '-Press|No|-InWindow|User Account Control|-Dump|User Account Control' : mode === 'admin-yes' ? '-Press|Yes|-InWindow|User Account Control|-Dump|User Account Control' : ''))
    const all = names()
    const mine = rowsOf(powershell(`Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'BroCrew*' } | Select-Object -ExpandProperty Name | ConvertTo-Json -Compress`)).map(String)
    const row = { t, running: mine, consent: all.includes('consent'), windows: wins.map((w) => `${w.process}: ${w.window}`).filter((w) => /BroCrew|User Account|Setup|install/i.test(w)) }
    for (const w of wins) { if (w.pressed) { uacDone = true; row.pressed = `${w.pressed} in ${w.window}`; row.uacTexts = w.texts } }
    timeline.push(row)
    say(`t+${String(t)} s ${JSON.stringify(row)}`)
    if ([8, 16, 32, 60, 100].includes(t)) try { pictureOfTheScreen(join(results, `screen-${String(t)}s.png`)) } catch {}
    // a message box of the installer (BroCrew Setup): say what it says, then press its button
    const box = wins.find((w) => /BroCrew Setup/i.test(w.window) && /Setup/i.test(w.process))
    if (box && !okDone && t >= 24) {
      const dumped = uia('-Dump|BroCrew Setup').find((w) => /BroCrew Setup/i.test(w.window))
      summary.installerWindowTexts = dumped?.texts
      say(`installer window texts: ${JSON.stringify(dumped?.texts)}`)
      if (mode !== 'admin-yes') { uia('-Press|OK|-InWindow|BroCrew Setup'); okDone = true; say('pressed OK in the installer window') }
    }
  }
  summary.timeline = timeline
  summary.installedAfter = apps()[0]?.DisplayVersion ?? null
  summary.fileVersion = String(powershell(`(Get-Item '${exe}').VersionInfo.FileVersion`)).trim()
  const lastRunning = timeline.at(-1).running
  summary.runningAtTheEnd = lastRunning
  try { pictureOfTheScreen(join(results, 'screen-end.png')) } catch {}
  // from its icon, as that person
  try { cdp.close() } catch {}
  const again = asTester(exe, flags)
  say(`opened again as tester, pid ${again}`)
  const cdp2 = await attach(PORT, { wait: 120_000 }).catch(() => null)
  summary.opensAgain = cdp2 !== null
  if (cdp2) {
    const s2 = await cdp2.evaluate('return await window.api.updates.read()').catch((e) => String(e))
    summary.afterReopen = s2
    await sleep(60_000)
    summary.stateOneMinuteLater = (await cdp2.evaluate('return await window.api.updates.read()').catch((e) => String(e)))
    summary.runningOneMinuteLater = rowsOf(powershell(`Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'BroCrew*' } | Select-Object -ExpandProperty Name | ConvertTo-Json -Compress`)).map(String)
    try { pictureOfTheScreen(join(results, 'screen-reopened.png')) } catch {}
  }
  exitCode = 0
} catch (error) {
  fail(error.stack ?? String(error))
} finally {
  keep('summary.json', JSON.stringify(summary, null, 2))
  keep('harness.log', `${record.lines.join('\n')}\n`)
  try { await standIn?.close() } catch {}
  process.exit(exitCode)
}
