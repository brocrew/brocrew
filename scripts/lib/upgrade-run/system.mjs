import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import {
  appExeIn,
  bundleIn,
  requireEvidence,
  sha256,
  verifyCandidateSkills,
} from '../upgrade-path.mjs'
import { os, candidateNames, installKey, productNames, check, must } from './settings.mjs'

// 695-visible: normal upgrade rehearsal checks person-like starts on a hosted runner.
function run(program, argv, options = {}) {
  const done = spawnSync(program, argv, { encoding: 'utf8', timeout: 300_000, ...options })
  if (done.status !== 0) {
    throw new Error(
      `${program} ${argv.join(' ')} exited ${String(done.status)}: ${`${done.stderr ?? ''}${done.stdout ?? ''}`.trim().slice(0, 800)}`,
    )
  }
  return done.stdout ?? ''
}

function powershell(script) {
  return run(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${script}\nexit 0`,
    ],
    { timeout: 60_000, windowsHide: true },
  )
}
const rowsOf = (json) => {
  const text = json.trim()
  if (text === '') return []
  const parsed = JSON.parse(text)
  return Array.isArray(parsed) ? parsed : [parsed]
}
function appsEntries() {
  return rowsOf(
    powershell(
      [
        `$keys = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'`,
        `$rows = foreach ($key in $keys) { if (Test-Path $key) { Get-ChildItem -LiteralPath $key -ErrorAction SilentlyContinue | ForEach-Object { Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue } } }`,
        `$installedIn = { param($guid) foreach ($root in 'HKCU:\\Software', 'HKLM:\\Software') { $at = Join-Path $root $guid; if (Test-Path -LiteralPath $at) { (Get-ItemProperty -LiteralPath $at -ErrorAction SilentlyContinue).InstallLocation } } }`,
        `$rows | Where-Object { $_.PSChildName -eq '${installKey}' } | Select-Object PSChildName,DisplayName,DisplayVersion,UninstallString,@{n='InstallLocation';e={ & $installedIn $_.PSChildName | Select-Object -First 1 }} | ConvertTo-Json -Compress`,
      ].join('\n'),
    ),
  )
}
const windowsProcesses = () => {
  if (productNames.size === 0) return []
  const programs = [...productNames].map((name) => `'${name}.exe'`).join(',')
  return rowsOf(
    powershell(
      `Get-CimInstance Win32_Process | Where-Object { @(${programs}) -contains $_.Name } | Select-Object ProcessId,ParentProcessId,CommandLine,ExecutablePath | ConvertTo-Json -Compress`,
    ),
  )
}
const macPlistValue = (bundle, key) =>
  run('/usr/bin/plutil', ['-extract', key, 'raw', join(bundle, 'Contents', 'Info.plist')]).trim()
function bundlesOfTheApp() {
  return readdirSync('/Applications')
    .filter((name) => name.endsWith('.app'))
    .filter((name) => {
      const id = spawnSync(
        '/usr/bin/plutil',
        [
          '-extract',
          'CFBundleIdentifier',
          'raw',
          join('/Applications', name, 'Contents', 'Info.plist'),
        ],
        { encoding: 'utf8' },
      )
      return id.status === 0 && id.stdout.trim() === candidateNames.appId
    })
    .sort()
}
const samePath = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  (os === 'windows'
    ? resolve(a).toLowerCase() === resolve(b).toLowerCase()
    : resolve(a) === resolve(b))
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function installedCandidateSkills(candidate) {
  const folder =
    os === 'windows'
      ? join(dirname(candidate.exe), 'resources', 'built-in-skills')
      : join(candidate.exe, 'Contents', 'Resources', 'built-in-skills')
  requireEvidence(
    lstatSync(folder).isDirectory() && !lstatSync(folder).isSymbolicLink(),
    'The installed candidate skill folder is not a directory.',
  )
  const read = (path, limit) => {
    const stat = lstatSync(path)
    requireEvidence(
      stat.isFile() && !stat.isSymbolicLink() && stat.size <= limit,
      'A candidate skill file is missing, linked or too large.',
    )
    return readFileSync(path)
  }
  const manifest = JSON.parse(read(join(folder, 'manifest.json'), 1_048_576).toString('utf8'))
  requireEvidence(Array.isArray(manifest.skills), 'The candidate skill manifest has no entries.')
  const bodies = new Map()
  for (const item of manifest.skills) {
    requireEvidence(
      typeof item?.name === 'string' && /^[a-z][a-z0-9-]{0,99}$/.test(item.name),
      'A candidate skill name is invalid.',
    )
    const inside = join(folder, item.name)
    requireEvidence(
      lstatSync(inside).isDirectory() && !lstatSync(inside).isSymbolicLink(),
      'A candidate skill body folder is not a directory.',
    )
    bodies.set(item.name, read(join(inside, 'SKILL.md'), 65_536))
  }
  const directories = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => entry.name)
    .sort()
  requireEvidence(
    JSON.stringify(directories) === JSON.stringify([...bodies.keys()].sort()),
    'The installed candidate skill folders do not match its manifest.',
  )
  return verifyCandidateSkills(manifest, bodies)
}

function install(installer, label) {
  const bytes = readFileSync(installer)
  const facts = { installer: basename(installer), bytes: bytes.length, sha256: sha256(bytes) }
  if (os === 'windows') {
    const silent = spawnSync(installer, ['/S'], { timeout: 300_000, windowsHide: true })
    const entries = appsEntries()
    Object.assign(facts, { exit: silent.status, entries })
    const folder = entries[0]?.InstallLocation ?? null
    must(
      silent.status === 0 && entries.length === 1 && folder !== null,
      `${label}: its installer ran silently, and Windows lists the app once`,
      facts,
    )
    facts.files = readdirSync(folder).sort()
    const { exe: program, productName } = appExeIn(facts.files)
    facts.productName = productName
    productNames.add(productName)
    const exe = join(folder, program)
    must(existsSync(exe), `${label}: installed in ${folder}, as ${program}`, facts)
    const startedByItself = windowsProcesses()
    if (
      !check(startedByItself.length === 0, `${label}: its installer started nothing`, {
        startedByItself,
      })
    ) {
      for (const row of startedByItself) {
        spawnSync('taskkill', ['/PID', String(row.ProcessId), '/T', '/F'], { windowsHide: true })
      }
    }
    return { exe, program: exe, productName, facts }
  }
  const mount = mkdtempSync(join(tmpdir(), 'upgrade-path-image-'))
  run('/usr/bin/hdiutil', [
    'attach',
    '-nobrowse',
    '-readonly',
    '-noautoopen',
    '-mountpoint',
    mount,
    installer,
  ])
  let bundle
  let productName
  try {
    ;({ bundle, productName } = bundleIn(readdirSync(mount)))
    const into = join('/Applications', bundle)
    if (existsSync(into)) rmSync(into, { recursive: true, force: true })
    run('/usr/bin/ditto', ['--rsrc', '--extattr', join(mount, bundle), into])
  } finally {
    spawnSync('/usr/bin/hdiutil', ['detach', mount, '-force'], { encoding: 'utf8' })
  }
  const app = join('/Applications', bundle)
  facts.productName = productName
  productNames.add(productName)
  facts.version = macPlistValue(app, 'CFBundleShortVersionString')
  facts.codesign = spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], {
    encoding: 'utf8',
  }).status
  const program = join(app, 'Contents', 'MacOS', macPlistValue(app, 'CFBundleExecutable'))
  facts.inApplications = bundlesOfTheApp()
  must(existsSync(program), `${label}: ${app} is in place`, facts)
  return { exe: app, program, productName, facts }
}

/** Every top-level window of a process, front to back, and a message posted to one, for PowerShell. */
const USER32 = `$source = @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class UpgradeWindows {
  public delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint relation);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint message, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect rect);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int index);
  public static List<string[]> Of(uint wanted) {
    var rows = new List<string[]>();
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pid == wanted) {
        var kind = new StringBuilder(256); var title = new StringBuilder(256);
        GetClassName(h, kind, 256); GetWindowText(h, title, 256);
        Rect box; GetWindowRect(h, out box);
        rows.Add(new string[] { h.ToInt64().ToString(), kind.ToString(), title.ToString(),
          IsWindowVisible(h).ToString(), IsWindowEnabled(h).ToString(), GetWindow(h, 4).ToInt64().ToString(),
          box.Left + "," + box.Top + "," + box.Right + "," + box.Bottom, GetWindowLong(h, -16).ToString("X8"), GetWindowLong(h, -20).ToString("X8") });
      }
      return true;
    }, IntPtr.Zero);
    return rows;
  }
}
'@
Add-Type -TypeDefinition $source`

/**
 * Ask a Windows app to close as its close button does: WM_CLOSE to each titled window of `pid`, and
 * say which. ⛔ Not `taskkill`, which posts to whichever top-level window is in front: Chromium
 * sometimes keeps an untitled one of its own there, and the app never hears.
 */
function askTheAppToClose(pid) {
  const script = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    USER32,
    `$asked = @(foreach ($r in [UpgradeWindows]::Of(${String(pid)})) { if ($r[1] -eq 'Chrome_WidgetWin_1' -and $r[2] -ne '' -and $r[5] -eq '0') { [void][UpgradeWindows]::PostMessage([IntPtr][long]$r[0], 0x10, [IntPtr]::Zero, [IntPtr]::Zero); [pscustomobject]@{ handle = $r[0]; title = $r[2] } } })`,
    'ConvertTo-Json -Compress -InputObject $asked',
    'exit 0',
  ].join('\n')
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return rowsOf(
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      timeout: 60_000,
      windowsHide: true,
    }),
  )
}

/** The windows of `pid` with their place and style, the pointer, and the screen saved to `picture`. */
function windowsAndScreen(pid, picture) {
  const script = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    USER32,
    'Add-Type -AssemblyName System.Windows.Forms, System.Drawing',
    `$rows = @(foreach ($r in [UpgradeWindows]::Of(${String(pid)})) { [pscustomobject]@{ handle = $r[0]; class = $r[1]; title = $r[2]; visible = $r[3]; owner = $r[5]; rect = $r[6]; style = $r[7]; exStyle = $r[8] } })`,
    '$pointer = [System.Windows.Forms.Cursor]::Position',
    "$second = @($rows | Where-Object { $_.class -eq 'Chrome_WidgetWin_1' -and $_.visible -eq 'True' }).Count -gt 1",
    `if ($second) { $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height; $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $bmp.Save('${picture.replaceAll("'", "''")}', [System.Drawing.Imaging.ImageFormat]::Png) }`,
    'ConvertTo-Json -Compress -Depth 4 -InputObject @([pscustomobject]@{ pointer = "$($pointer.X),$($pointer.Y)"; windows = $rows })',
    'exit 0',
  ].join('\n')
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return rowsOf(
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      timeout: 60_000,
      windowsHide: true,
    }),
  )
}

export {
  windowsAndScreen,
  askTheAppToClose,
  run,
  appsEntries,
  windowsProcesses,
  bundlesOfTheApp,
  samePath,
  alive,
  installedCandidateSkills,
  install,
}
