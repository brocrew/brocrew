// A person's update inside the app on Windows, from the last public version to this release's own
// files, before they are published:
//
//   node scripts/windows-public-update.mjs --predecessor DIR --candidate DIR --version X.Y.Z
//     --workspace default|another --evidence DIR
//
// Both folders hold what a release publishes for Windows: the signed installer and `latest.yml`
// (the candidate's blockmap too). The installed public app is not changed. A stand-in on this machine
// answers as brocrew.app and GitHub, and the firewall keeps the app from anything else.
//
// The public version is installed and makes data. Then the candidate is offered, and Check for
// updates, Download and Restart to update are pressed in its window. ⛔ It fails unless BroCrew comes
// back by itself as the candidate, with the data. From another workspace than the default one, our
// own installer script has to open it again there.
//
// ⛔ It installs software: it runs only on a GitHub-hosted Windows runner, and refuses where BroCrew
// is already installed or has data.
import { spawn, spawnSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { startControlledTransport } from './mac-signed-upgrade-transport.mjs'
import { packagedCandidateLineage } from './lib/mac-candidate-lineage.mjs'
import { databaseSnapshot } from './lib/mac-update-test.mjs'
import { dataPreserved } from './lib/mac-upgrade-preservation.mjs'
import {
  aRecord,
  aScriptedModel,
  attach,
  codexConfigFor,
  menuSays,
  openTheUpdatesMenu,
  press,
  screenshot,
  sleep,
  theAppsEnvironment,
  until,
} from './lib/update-rehearsal-app.mjs'
import { goesOn, makeData, rowsShown, whatBShows } from './lib/update-rehearsal-data.mjs'
import { askTheAppToClose } from './lib/windows-close.mjs'
import {
  broBotEntries,
  cameBack,
  installFolderOf,
  mainProcesses,
  rowsOf,
} from './lib/windows-update-test.mjs'
import { readUpdateFile } from './release-check.mjs'

/** From the press on Restart to update until the new version runs. A slow hosted machine took 200 s. */
const COMES_BACK_WITHIN_MS = 420_000
const PORT = 9339

const { values } = parseArgs({
  options: {
    predecessor: { type: 'string' },
    candidate: { type: 'string' },
    version: { type: 'string' },
    workspace: { type: 'string' },
    evidence: { type: 'string' },
  },
})
if (
  process.env.GITHUB_ACTIONS !== 'true' ||
  process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
  process.platform !== 'win32'
) {
  console.error('windows-public-update runs only on a GitHub-hosted Windows runner.')
  process.exit(2)
}
if (
  !values.predecessor ||
  !values.candidate ||
  !values.version ||
  !values.evidence ||
  !['default', 'another'].includes(values.workspace)
) {
  console.error(
    'usage: windows-public-update.mjs --predecessor DIR --candidate DIR --version X.Y.Z --workspace default|another --evidence DIR',
  )
  process.exit(2)
}

const results = resolve(values.evidence)
mkdirSync(results, { recursive: true })
const record = aRecord(results, 'windows-public-update')
const { say, check, must, fail, failures, keep } = record

/** One release as the stand-in serves it: its folder, update file and the files it may be asked for. */
function releaseIn(folder) {
  const directory = resolve(folder)
  const manifest = readFileSync(join(directory, 'latest.yml'), 'utf8')
  const said = readUpdateFile(manifest)
  const installer = `BroCrew-Setup-${said.version}-x64.exe`
  return {
    directory,
    manifest,
    version: said.version,
    installer,
    names: readdirSync(directory).filter(
      (name) => name === 'latest.yml' || name.startsWith(installer),
    ),
  }
}
const before = releaseIn(values.predecessor)
const after = releaseIn(values.candidate)
const summary = {
  from: before.version,
  to: after.version,
  workspace: values.workspace,
  steps: {},
}

function powershell(script) {
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    timeout: 120_000,
    windowsHide: true,
  })
  if (run.status !== 0)
    throw new Error(`PowerShell exited ${String(run.status)}: ${String(run.stderr).slice(0, 400)}`)
  return run.stdout
}
const appsEntries = () =>
  broBotEntries(
    rowsOf(
      powershell(
        `$rows = foreach ($key in 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall') { if (Test-Path $key) { Get-ChildItem $key | ForEach-Object { Get-ItemProperty $_.PSPath } } }; $rows | Where-Object { $_.DisplayName -like 'BroCrew*' } | Select-Object DisplayName,DisplayVersion,InstallLocation,UninstallString | ConvertTo-Json -Compress`,
      ),
    ),
  )
const broBotProcesses = () =>
  rowsOf(
    powershell(
      `Get-CimInstance Win32_Process -Filter "Name='BroCrew.exe'" | Select-Object ProcessId,CommandLine,ExecutablePath | ConvertTo-Json -Compress`,
    ),
  )

/** Whether process `pid` has a window on the screen that answers. */
const showsItsWindow = (pid) =>
  rowsOf(
    powershell(
      `Get-Process -Id ${String(pid)} -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Responding } | Select-Object Id | ConvertTo-Json -Compress; exit 0`,
    ),
  ).length === 1
/** A picture of the whole screen: nothing can attach to the window the update itself opened. */
const pictureOfTheScreen = (file) =>
  powershell(
    `Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $screen = [System.Windows.Forms.SystemInformation]::VirtualScreen; $picture = New-Object System.Drawing.Bitmap $screen.Width, $screen.Height; [System.Drawing.Graphics]::FromImage($picture).CopyFromScreen($screen.Location, [System.Drawing.Point]::Empty, $screen.Size); $picture.Save('${file.replace(/'/g, "''")}')`,
  )

/** Ask a BroCrew to close as its close button does, and wait until no BroCrew is left. */
async function close(pid, label) {
  askTheAppToClose(pid)
  must(
    Boolean(await until(() => broBotProcesses().length === 0, 90_000, 2_000)),
    `${label} closed when asked`,
  )
}

const defaultFolder = join(process.env.APPDATA, '@brobot2', 'desktop')
/** `null` for the default workspace; else the folder the app is started on. */
const namedFolder =
  values.workspace === 'another'
    ? join(process.env.USERPROFILE, 'BroCrew workspaces', 'Team’s research ü')
    : null
const dataFolder = namedFolder ?? defaultFolder
if (existsSync(defaultFolder) || existsSync(dataFolder) || appsEntries().length > 0) {
  console.error('BroCrew is already installed here, or has data: refusing.')
  process.exit(2)
}

let model = null
let standIn = null
let exitCode = 1
try {
  must(
    before.version !== after.version,
    `an update from ${before.version} to another version, ${after.version}`,
  )
  must(after.version === values.version, `the candidate's update file names ${values.version}`)

  // ── the public version, installed as a person installs it ────────────────────────────────────
  const install = spawnSync(join(before.directory, before.installer), ['/S'], {
    timeout: 420_000,
    windowsHide: true,
  })
  const installed = appsEntries()
  must(
    install.status === 0 &&
      installed.length === 1 &&
      installed[0].DisplayVersion === before.version,
    `${before.version} is installed (exit ${String(install.status)}): ${JSON.stringify(installed)}`,
  )
  const installDir = installFolderOf(installed[0])
  const exe = join(installDir, 'BroCrew.exe')
  // The app's only way out is the proxy on this machine: it cannot ask the real feed.
  powershell(
    `New-NetFirewallRule -DisplayName 'public update check' -Direction Outbound -Action Block -Program '${exe}' | Out-Null`,
  )

  standIn = await startControlledTransport({ folder: results, initial: before, closed: true })
  model = await aScriptedModel('never-held', record.stamp)
  const codexHome = join(dataFolder, 'provider-homes', 'default', 'brobot', 'codex')
  mkdirSync(codexHome, { recursive: true })
  writeFileSync(join(codexHome, 'config.toml'), codexConfigFor(model.port))

  /** The app as a person's shortcut starts it, plus the stand-in and the window's test port. */
  const start = async (logName) => {
    const fd = openSync(join(results, logName), 'a')
    const child = spawn(
      exe,
      [
        `--user-data-dir=${dataFolder}`,
        `--remote-debugging-port=${String(PORT)}`,
        `--proxy-server=${standIn.address}`,
        `--ignore-certificate-errors-spki-list=${standIn.spki}`,
      ],
      { stdio: ['ignore', fd, fd], env: theAppsEnvironment({ kind: 'generic' }) },
    )
    closeSync(fd)
    return { child, cdp: await attach(PORT) }
  }
  // ── it makes its data, while it is still the newest ──────────────────────────────────────────
  const first = await start('before-first.log')
  const made = await makeData(first.cdp, { say, connectionId: 'codex:api-key' })
  const rows = await rowsShown(first.cdp, made.conversations)
  first.cdp.close()
  await close(first.child.pid, before.version)
  const data = databaseSnapshot(join(dataFolder, 'brobot2.sqlite'))

  // ── the new version is offered: check, download and restart, as a person presses ─────────────
  const old = await start('before-update.log')
  // The app looks by itself 30 s after a start. That look is left to find nothing new, so that the
  // candidate is found by the press on Check for updates.
  await sleep(35_000)
  standIn.switchTo(after)
  await openTheUpdatesMenu(old.cdp)
  await press(old.cdp, '[data-cy="updates-check"]')
  const found = await until(async () => {
    const said = await menuSays(old.cdp)
    return said.kind === 'available' || said.kind === 'error' ? said : null
  }, 120_000)
  summary.steps.found = found
  must(
    found?.said === `BroCrew ${after.version} is available.`,
    `${before.version} finds ${after.version}: ${JSON.stringify(found)}`,
  )
  await press(old.cdp, '[data-cy="updates-download"]')
  const ready = await until(
    async () => {
      const said = await menuSays(old.cdp)
      return said.kind === 'ready' || said.kind === 'error' ? said : null
    },
    600_000,
    2_000,
  )
  await screenshot(old.cdp, join(results, '1-ready-to-restart.png'))
  must(
    ready?.said === `BroCrew ${after.version} is ready.`,
    `downloaded, ready to restart: ${JSON.stringify(ready)}`,
  )
  const pressed = Date.now()
  await press(old.cdp, '[data-cy="updates-restart"]')

  // ── BroCrew comes back by itself, once, as the new version ───────────────────────────────────
  const back = await until(
    () => {
      if (appsEntries()[0]?.DisplayVersion !== after.version) return null
      const started = cameBack(broBotProcesses(), namedFolder)
      return started !== null && showsItsWindow(started.ProcessId) ? started : null
    },
    COMES_BACK_WITHIN_MS,
    3_000,
  )
  const seconds = Math.round((Date.now() - pressed) / 1000)
  summary.steps.back = back && { ...back, seconds }
  must(
    back !== null && seconds <= COMES_BACK_WITHIN_MS / 1000,
    `BroCrew came back by itself as ${after.version}, its window on the screen, within ${String(COMES_BACK_WITHIN_MS / 1000)} s of the press (${String(seconds)} s); installed: ${JSON.stringify(appsEntries())}; running: ${JSON.stringify(mainProcesses(broBotProcesses()))}`,
  )
  check(back.exact, `on the ${values.workspace} workspace: ${JSON.stringify(back.args)}`)
  check(
    String(back.ExecutablePath).toLowerCase() === exe.toLowerCase(),
    `it runs from the installed folder: ${String(back.ExecutablePath)}`,
  )
  await sleep(30_000)
  const running = mainProcesses(broBotProcesses())
  check(
    running.length === 1 &&
      running[0].ProcessId === back.ProcessId &&
      showsItsWindow(back.ProcessId),
    `30 s later it is the same BroCrew, the only one, and its window answers: ${String(running.length)} running`,
  )
  check(appsEntries().length === 1, 'there is one Apps entry')
  pictureOfTheScreen(join(results, '2-back.png'))
  await close(back.ProcessId, `${after.version}, as the update started it`)

  // ── the data, then the window a person sees ──────────────────────────────────────────────────
  const kept = databaseSnapshot(join(dataFolder, 'brobot2.sqlite'))
  summary.steps.data = dataPreserved(data, kept, {
    candidateLineage: packagedCandidateLineage(join(installDir, 'resources', 'app.asar'), [
      { baseline: { before: data } },
    ]),
    retentionVersion: after.version,
  })
  check(
    true,
    `the conversations and their history are unchanged: ${JSON.stringify(summary.steps.data)}`,
  )
  const again = await start('after.log')
  const version = (await again.cdp.evaluate('return await window.api.updates.read()')).version
  check(version === after.version, `the window says ${String(version)}`)
  const problems = await whatBShows(again.cdp, made, rows)
  check(
    problems.length === 0,
    `the window shows the conversations and the unsent draft, and asks nothing${problems.length ? `: ${problems.join('; ')}` : ''}`,
  )
  const on = await goesOn(again.cdp, made.conversations[0])
  check(on.answered, `a conversation from before is answered (${String(on.seconds)} s)`)
  await screenshot(again.cdp, join(results, '3-after.png'))
  again.cdp.close()
  await close(again.child.pid, after.version)

  const asked = (name) =>
    standIn.requests.some(
      (one) => one.completed && one.version === after.version && one.path.endsWith(`/${name}`),
    )
  check(
    asked('latest.yml') && asked(after.installer),
    'the update information and the installer came from the stand-in',
  )
  standIn.requireHealthy()
  exitCode = failures.length === 0 ? 0 : 1
} catch (error) {
  fail(error.stack ?? String(error))
} finally {
  keep('stand-in.json', JSON.stringify(standIn?.requests ?? [], null, 2))
  keep('summary.json', JSON.stringify({ ...summary, failures, minutes: record.minutes() }, null, 2))
  keep('harness.log', `${record.lines.join('\n')}\n`)
  const log = join(dataFolder, 'logs', 'brocrew.log')
  if (existsSync(log)) keep('brocrew.log', readFileSync(log, 'utf8'))
  await standIn?.close()
  model?.close?.()
  process.exit(exitCode)
}
