// 695-visible: installs the signed build on a hosted Mac and watches it update; its own window is
// the one a person sees.
//
// The new version can itself update. It is installed from its disk image, offered its own ZIP as
// the next version by the stand-in, and must replace itself and come back by itself.
//
//   node scripts/mac-update-itself.mjs --candidate DIR --candidate-source SHA --evidence DIR
import { existsSync, readFileSync, statSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  observeMacReplacement,
  pressCheckForTheCandidate,
  quitRestartedMacApp,
  requestNativeMacRestart,
  waitForNativeMacDownload,
} from './lib/mac-native-upgrade.mjs'
import {
  assertHostedMac,
  checkedMacBundle,
  diskImageFrom,
  launchServicesArguments,
  macCommands,
  observeMacWindow,
  requireEvidence,
  waitFor,
} from './lib/mac-update-test.mjs'
import {
  connectDevTools,
  listedByALaunchSince,
  openUpdates,
  press,
  screenshot,
  theAppsEnvironment,
} from './lib/update-rehearsal-app.mjs'
import { candidateNames } from './mac-signed-upgrade-contract.mjs'
import { offeredAgain, startControlledTransport } from './mac-signed-upgrade-transport.mjs'
import { readUpdateFile } from './release-check.mjs'

assertHostedMac(process.env, process.platform, process.arch)
const { values } = parseArgs({
  options: {
    candidate: { type: 'string' },
    'candidate-source': { type: 'string' },
    evidence: { type: 'string' },
  },
})
requireEvidence(
  values.candidate && values['candidate-source'] && values.evidence,
  'Usage: --candidate <dir> --candidate-source <commit> --evidence <dir>.',
)

const app = '/Applications/BroCrew.app'
const program = join(app, 'Contents', 'MacOS', 'BroCrew')
const port = 9339
const evidence = resolve(values.evidence)
/** A folder of this check's own: what earlier steps left on the runner is not in it. */
const data = join(process.env.RUNNER_TEMP, 'UpdatesItself')
const directory = resolve(values.candidate)
const manifest = readFileSync(join(directory, 'latest-mac.yml'), 'utf8')
const { version } = readUpdateFile(manifest)
const release = { version, directory, manifest, names: candidateNames(version) }
const next = offeredAgain(release)
const summary = { version, offeredAs: next.version }
const { run, plist, processInfo } = macCommands(() => {})
const click = (cdp, selector) => press(cdp, selector, { wait: 180_000 })

let transport = null
let running = null
let restarted = null
let mounted = null
let installed = false
try {
  requireEvidence(!existsSync(app) && !existsSync(data), 'BroCrew or this folder is already here.')
  await mkdir(evidence, { recursive: true })
  const image = join(directory, diskImageFrom(manifest, version).url)
  const attached = await plist('/usr/bin/hdiutil', [
    'attach',
    image,
    '-readonly',
    '-nobrowse',
    '-plist',
  ])
  mounted = attached['system-entities'].find((one) => one['mount-point'])?.['mount-point']
  requireEvidence(mounted, 'The disk image did not mount.')
  installed = true
  await run('/usr/bin/ditto', ['--rsrc', '--extattr', join(mounted, 'BroCrew.app'), app])
  await run('/usr/bin/hdiutil', ['detach', mounted])
  mounted = null

  // The stand-in is the app's only way out while it runs under this check.
  transport = await startControlledTransport({ folder: evidence, initial: release, closed: true })
  await run(
    '/usr/bin/open',
    launchServicesArguments(app, evidence, 'installed', port, {
      appArguments: [
        `--user-data-dir=${data}`,
        `--proxy-server=${transport.address}`,
        `--ignore-certificate-errors-spki-list=${transport.spki}`,
      ],
    }),
    { env: theAppsEnvironment({ kind: 'generic', url: transport.address }) },
  )
  const { cdp } = await observeMacWindow({
    app,
    port,
    stage: 'installed',
    log: join(evidence, 'installed.log'),
    expected: {
      version,
      source: values['candidate-source'],
      clean: true,
      data,
      isDefault: false,
      conversations: 0,
    },
    run,
    processInfo,
    connect: (url) => connectDevTools(url, { answerWithin: 60_000, connectWithin: 30_000 }),
    attempts: [],
    verifyBundle: () => checkedMacBundle(app, version, undefined, run),
    onChild: (child) => {
      running = child
    },
  })
  const before = statSync(program, { bigint: true }).ino

  await openUpdates(cdp)
  await pressCheckForTheCandidate(cdp, () => transport.switchTo(next), click)
  await waitFor(async () => {
    const { state } = await cdp.evaluate('return await window.api.updates.read()')
    if (state.kind === 'error') throw new Error(state.message)
    return state.kind === 'available' && state.version === next.version
  }, 'the new version is offered itself as the next one')
  await click(cdp, '[data-cy=updates-download]')
  await waitForNativeMacDownload(cdp, next.version, 'its own ZIP is downloaded and prepared')
  await screenshot(cdp, join(evidence, 'ready-to-restart.png'))
  const pressed = Date.now()
  await requestNativeMacRestart({ cdp, data, result: {} }, next.version, {
    previous: running,
    click,
    processInfo,
    evidence,
    settings: join(process.env.HOME, 'Library', 'Application Support', '@brobot2', 'settings.json'),
    app,
  })
  const previous = running
  running = null
  previous.browser.close()
  cdp.close()
  restarted = await observeMacReplacement({ app, version, previous, run, processInfo })
  // The version is the same before and after: only a program written anew shows the replacement.
  requireEvidence(
    statSync(program, { bigint: true }).ino !== before,
    'BroCrew came back, but its program was not replaced.',
  )
  await waitFor(
    async () =>
      listedByALaunchSince(await readFile(join(data, 'logs', 'brocrew.log'), 'utf8'), pressed),
    'the replaced app gives its window the conversations',
  )
  summary.restarted = { ...restarted, seconds: (Date.now() - pressed) / 1000 }
  restarted = await quitRestartedMacApp(restarted, processInfo)
  transport.requireHealthy()
  summary.success = true
} catch (error) {
  summary.success = false
  summary.failure = error.stack ?? String(error)
  console.error(summary.failure)
  process.exitCode = 1
} finally {
  for (const child of [running, restarted])
    if (child) await quitRestartedMacApp(child, processInfo).catch((error) => console.error(error))
  if (mounted) await run('/usr/bin/hdiutil', ['detach', mounted])
  await transport?.close()
  if (installed) await rm(app, { recursive: true, force: true })
  await mkdir(evidence, { recursive: true })
  await writeFile(join(evidence, 'summary.json'), JSON.stringify(summary, null, 2))
  console.log(JSON.stringify(summary))
  process.exit(process.exitCode ?? 0)
}
