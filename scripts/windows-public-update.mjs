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
//
// ⚠️ 695-visible: the app is started as a person starts it, so that its own buttons are pressed and
// the window the update opens is the one a person sees. Only on a hosted runner.
import { spawn, spawnSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { offeredAgain, startControlledTransport } from './mac-signed-upgrade-transport.mjs'
import { packagedCandidateLineage } from './lib/mac-candidate-lineage.mjs'
import { databaseSnapshot } from './lib/mac-update-test.mjs'
import { dataPreserved } from './lib/mac-upgrade-preservation.mjs'
import {
  aRecord,
  aScriptedModel,
  attach,
  codexConfigFor,
  listedByALaunchSince,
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
import { pictureOfTheScreen, powershell, showsItsWindow } from './lib/windows-screen.mjs'
import { readUpdateFile } from './release-check.mjs'

/** From the press on Restart to update until BroCrew runs again; a hosted machine takes about 30 s. */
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
      `Get-CimInstance Win32_Process -Filter "Name='BroCrew.exe'" | Select-Object ProcessId,CommandLine,ExecutablePath,@{n='Created';e={$_.CreationDate.ToUniversalTime().ToString('o')}} | ConvertTo-Json -Compress`,
    ),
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
const appLog = join(dataFolder, 'logs', 'brocrew.log')
if (existsSync(defaultFolder) || existsSync(dataFolder) || appsEntries().length > 0) {
  console.error('BroCrew is already installed here, or has data: refusing.')
  process.exit(2)
}

let model = null
let standIn = null
let exe = null
let exitCode = 1

/**
 * From a running BroCrew: Check for updates, Download and Restart to update, pressed as a person
 * presses them, until BroCrew is back by itself and the candidate is the installed version.
 */
async function takeTheUpdate(cdp, offered, hop) {
  const running = (await cdp.evaluate('return await window.api.updates.read()')).version
  // The app's own first look, 30 s after a start, is left to find nothing new first: the offer
  // is then found by the press on Check for updates.
  await openTheUpdatesMenu(cdp)
  must(
    Boolean(await until(async () => /^Up to date/.test((await menuSays(cdp)).said ?? ''), 120_000)),
    `${running} has looked by itself and found nothing newer`,
  )
  standIn.switchTo(offered)
  await press(cdp, '[data-cy="updates-check"]')
  const found = await until(async () => {
    const said = await menuSays(cdp)
    return said.kind === 'available' || said.kind === 'error' ? said : null
  }, 120_000)
  must(
    found?.said === `BroCrew ${offered.version} is available.`,
    `${running} finds ${offered.version}: ${JSON.stringify(found)}`,
  )
  await press(cdp, '[data-cy="updates-download"]')
  const ready = await until(
    async () => {
      const said = await menuSays(cdp)
      return said.kind === 'ready' || said.kind === 'error' ? said : null
    },
    600_000,
    2_000,
  )
  await screenshot(cdp, join(results, `${hop}-ready-to-restart.png`))
  must(
    ready?.said === `BroCrew ${offered.version} is ready.`,
    `downloaded, ready to restart: ${JSON.stringify(ready)}`,
  )
  const pressed = Date.now()
  let backAt = null
  await press(cdp, '[data-cy="updates-restart"]')

  // ── BroCrew comes back by itself, once ───────────────────────────────────────────────────────
  // One deadline, counted from the press; a failure waits no longer than that either.
  const back = await until(
    () => {
      if (appsEntries()[0]?.DisplayVersion !== after.version) return null
      const started = cameBack(broBotProcesses(), namedFolder)
      // The list must have been given to this very process: a launch that began after it did.
      if (
        started === null ||
        !showsItsWindow(started.ProcessId) ||
        !listedByALaunchSince(readFileSync(appLog, 'utf8'), Date.parse(started.Created))
      )
        return null
      backAt = Date.now()
      return started
    },
    pressed + COMES_BACK_WITHIN_MS - Date.now(),
    3_000,
  )
  summary.steps[`update ${hop}`] = back && { ...back, seconds: (backAt - pressed) / 1000 }
  must(
    back !== null && backAt - pressed <= COMES_BACK_WITHIN_MS,
    `BroCrew came back by itself as ${after.version}, its window on the screen with the conversations listed, within ${String(COMES_BACK_WITHIN_MS / 1000)} s of the press; installed: ${JSON.stringify(appsEntries())}; running: ${JSON.stringify(mainProcesses(broBotProcesses()))}`,
  )
  check(back.exact, `on the ${values.workspace} workspace: ${JSON.stringify(back.args)}`)
  check(
    String(back.ExecutablePath).toLowerCase() === exe.toLowerCase(),
    `it runs from the installed folder: ${String(back.ExecutablePath)}`,
  )
  return back
}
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
  exe = join(installDir, 'BroCrew.exe')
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
  const back = await takeTheUpdate(old.cdp, after, '1')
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
  const asked = (name) =>
    standIn.requests.some(
      (one) => one.completed && one.version === after.version && one.path.endsWith(`/${name}`),
    )
  check(
    asked('latest.yml') && asked(after.installer),
    'the update information and the installer came from the stand-in',
  )
  standIn.requireHealthy()
  // ── the new version can itself update: it is offered its own installer as the next version ──
  if (failures.length === 0) {
    // An installer that ran has written the program as a new file; the version cannot show it.
    const program = statSync(exe, { bigint: true }).ino
    const twice = await takeTheUpdate(again.cdp, offeredAgain(after), '4')
    again.cdp.close()
    check(
      statSync(exe, { bigint: true }).ino !== program,
      'the installer ran and wrote the program anew',
    )
    await close(twice.ProcessId, `${after.version}, as its own update started it`)
  } else {
    again.cdp.close()
    await close(again.child.pid, after.version)
  }

  standIn.requireHealthy()
  exitCode = failures.length === 0 ? 0 : 1
} catch (error) {
  fail(error.stack ?? String(error))
} finally {
  keep('stand-in.json', JSON.stringify(standIn?.requests ?? [], null, 2))
  keep('summary.json', JSON.stringify({ ...summary, failures, minutes: record.minutes() }, null, 2))
  keep('harness.log', `${record.lines.join('\n')}\n`)
  if (existsSync(appLog)) keep('brocrew.log', readFileSync(appLog, 'utf8'))
  await standIn?.close()
  model?.close?.()
  process.exit(exitCode)
}
