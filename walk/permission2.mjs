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
const summary = { mode, label: values.label }
let exitCode = 1
try {
  const sys = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System'
  powershell(`New-LocalUser -Name tester -Password (ConvertTo-SecureString '${pw}' -AsPlainText -Force) -PasswordNeverExpires | Out-Null; Add-LocalGroupMember -Group Users -Member tester; ` + (mode === 'standard-deny' ? '' : 'Add-LocalGroupMember -Group Administrators -Member tester; '))
  if (mode === 'standard-deny') powershell(`Set-ItemProperty '${sys}' -Name ConsentPromptBehaviorUser -Value 0 -Type DWord`)
  else powershell(`Set-ItemProperty '${sys}' -Name ConsentPromptBehaviorAdmin -Value 4 -Type DWord; Set-ItemProperty '${sys}' -Name PromptOnSecureDesktop -Value 0 -Type DWord`)
  summary.policy = String(powershell(`Get-ItemProperty '${sys}' | Select-Object EnableLUA,ConsentPromptBehaviorAdmin,ConsentPromptBehaviorUser,PromptOnSecureDesktop | ConvertTo-Json -Compress`)).trim()
  say(`policy ${summary.policy}`)
  // the old version, installed for all users by an administrator
  const install = spawnSync(join(dir, installerName), ['/S', '/allusers'], { timeout: 420_000, windowsHide: true })
  const entries = apps()
  must(install.status === 0 && entries.length === 1, `installed (${String(install.status)}): ${JSON.stringify(entries)}`)
  const exe = join(installFolderOf(entries[0]), 'BroCrew.exe')
  summary.installedBefore = entries[0].DisplayVersion
  // what the app does at the end of "Restart to update" for this install: it starts this installer, shown, for all users
  const shared = 'C:\\Users\\Public\\update'
  mkdirSync(shared, { recursive: true })
  const copy = join(shared, installerName)
  copyFileSync(join(dir, installerName), copy)
  powershell(`icacls '${shared}' /grant 'Users:(OI)(CI)RX' | Out-Null`)
  const before = new Set(names())
  const startedAt = Date.now()
  const pid = asTester(copy, ['--updated', '--force-run', '/allusers'])
  say(`installer started as tester, pid ${pid}`)
  let uacDone = false, okDone = false
  const timeline = []
  for (let t = 3; t <= 120; t += 3) {
    await sleep(Math.max(0, startedAt + t * 1000 - Date.now()))
    const wins = uia('')
    const all = names()
    if (!uacDone && mode !== 'standard-deny' && all.includes('consent') && t >= 9) {
      // The question stands on the screen: answer it as a person does, with the keyboard.
      const keys = mode === 'admin-no' ? '{ESC}' : '%y'
      powershell(`Add-Type -AssemblyName System.Windows.Forms; $ws = New-Object -ComObject WScript.Shell; $null = $ws.AppActivate('User Account Control'); Start-Sleep -Milliseconds 500; [System.Windows.Forms.SendKeys]::SendWait('${keys}')`)
      uacDone = true
      say(`the permission question stood at ${String(t)} s; keys sent: ${keys}`)
      try { pictureOfTheScreen(join(results, 'screen-question.png')) } catch {}
    }
    const mine = rowsOf(powershell(`Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'BroCrew*' } | Select-Object -ExpandProperty Name | ConvertTo-Json -Compress`)).map(String)
    const row = { t, running: mine, consent: all.includes('consent'), windows: wins.map((w) => `${w.process}: ${w.window}`).filter((w) => /BroCrew|User Account|Setup|install|Windows Security|Error/i.test(w)) }
    for (const w of wins) if (w.pressed) { uacDone = true; row.pressed = `${w.pressed} in ${w.window}`; row.uacTexts = w.texts }
    timeline.push(row)
    say(`t+${String(t)} s ${JSON.stringify(row)}`)
    if ([6, 12, 24, 45, 75].includes(t)) try { pictureOfTheScreen(join(results, `screen-${String(t)}s.png`)) } catch {}
    const box = wins.find((w) => /BroCrew Setup/i.test(w.window) && /Setup/i.test(w.process))
    if (box && !okDone && t >= 9) {
      const dumped = uia('-Dump|BroCrew Setup').find((w) => /BroCrew Setup/i.test(w.window))
      summary.installerWindowTexts = dumped?.texts
      say(`installer window texts: ${JSON.stringify(dumped?.texts)}`)
      if (mode !== 'admin-yes') { summary.pressedOk = JSON.stringify(uia('-Press|OK|-InWindow|BroCrew Setup')); okDone = true; say(`pressed OK: ${summary.pressedOk}`) }
    }
  }
  summary.timeline = timeline
  summary.installedAfter = apps()[0]?.DisplayVersion ?? null
  summary.fileVersion = String(powershell(`(Get-Item '${exe}').VersionInfo.FileVersion`)).trim()
  summary.newNames = names().filter((n) => !before.has(n))
  try { pictureOfTheScreen(join(results, 'screen-end.png')) } catch {}
  // the old BroCrew, started from its icon as that person
  const data = 'C:\\Users\\tester\\AppData\\Roaming\\@brobot2\\desktop'
  const again = asTester(exe, [`--user-data-dir=${data}`, `--remote-debugging-port=${String(PORT)}`])
  say(`BroCrew started as tester, pid ${again}`)
  const cdp = await attach(PORT, { wait: 150_000 }).catch(() => null)
  summary.opensAfterwards = cdp !== null
  if (cdp) {
    await sleep(30_000)
    summary.versionShown = (await cdp.evaluate('return (await window.api.updates.read()).version').catch((e) => String(e)))
    summary.updateState = (await cdp.evaluate('return (await window.api.updates.read()).state').catch((e) => String(e)))
    try { const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(results, 'window-afterwards.png'), Buffer.from(data, 'base64')) } catch {}
  }
  exitCode = 0
} catch (error) {
  fail(error.stack ?? String(error))
} finally {
  keep('summary.json', JSON.stringify(summary, null, 2))
  keep('harness.log', `${record.lines.join('\n')}\n`)
  process.exit(exitCode)
}
