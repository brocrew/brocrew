import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import {
  READY_LINE,
  assertHostedMac,
  checkedMacBundle,
  databaseSnapshot,
  macCommands,
  requireEvidence,
  stateBytes,
  statePreserved,
  waitFor,
} from './lib/mac-update-test.mjs'

assertHostedMac(process.env, process.platform, process.arch)
const [oldBundle, newBundle] = process.argv.slice(2)
requireEvidence(oldBundle && newBundle, 'Pass the public predecessor and ad hoc candidate bundles.')
const { run } = macCommands(() => {})
await checkedMacBundle(oldBundle, '0.2.82', run)
await checkedMacBundle(newBundle, '0.2.107', run)

const root = join(await realpath(process.env.RUNNER_TEMP), 'speaking-inventory-fixture')
const home = join(root, 'home')
const data = join(root, 'workspace')
const tmp = join(root, 'temp')
for (const path of [home, data, tmp]) await mkdir(path, { recursive: true, mode: 0o700 })
const inventory = 'speaking.json'
const database = join(data, 'brobot2.sqlite')
const snapshot = () => stateBytes(data, databaseSnapshot(database, { movedState: true }))

async function openWorkspace(bundle, label, inspect) {
  const executable = join(bundle, 'Contents', 'MacOS', 'BroCrew')
  const child = spawn(executable, ['--use-mock-keychain', `--user-data-dir=${data}`], {
    env: {
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      HOME: home,
      CFFIXED_USER_HOME: home,
      TMPDIR: tmp,
      LANG: 'en_US.UTF-8',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let ready = false
  let recent = ''
  function observe(chunk) {
    recent += chunk
    ready ||= recent.includes(READY_LINE)
    recent = recent.slice(-4096)
  }
  child.stdout.setEncoding('utf8').on('data', observe)
  child.stderr.setEncoding('utf8').on('data', observe)
  const exited = once(child, 'exit')
  try {
    await waitFor(
      () => {
        requireEvidence(
          child.exitCode === null && child.signalCode === null,
          `${label} exited before readiness.`,
        )
        return ready && existsSync(database)
      },
      `${label} opens the fictional workspace`,
      90_000,
    )
    console.log(`PASS ${label} opened the same fictional workspace`)
    return await inspect()
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
    const [exit, signal] = await exited
    requireEvidence(exit === 0 && signal === null, `${label} did not finish its ordinary quit.`)
  }
}

const before = await openWorkspace(oldBundle, 'Public 0.2.82', () => {
  const state = snapshot()
  requireEvidence(
    state[inventory] === undefined,
    'The public predecessor already has the new inventory.',
  )
  console.log('PASS the public predecessor leaves speaking.json absent')
  return state
})
await openWorkspace(newBundle, 'Ad hoc 0.2.107', async () => {
  await waitFor(() => existsSync(join(data, inventory)), 'the first speaking inventory', 65_000)
  const after = snapshot()
  // The signed rehearsal supplies baseline skills and checks all state. This smaller fixture
  // exercises the speaking inventory with bytes observed from the actual two apps.
  const baseline = { [inventory]: before[inventory] }
  const upgraded = { [inventory]: after[inventory] }
  statePreserved(baseline, upgraded)
  const value = JSON.parse(after[inventory].toString('utf8'))
  console.log(
    `PASS the upgraded workspace adds a valid inventory (${value.before.length} installed, ${value.met.length} observed)`,
  )
  console.log('PASS the corrected state comparison accepts the observed new file')
})
