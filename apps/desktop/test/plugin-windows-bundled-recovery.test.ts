import { randomUUID } from 'node:crypto'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { buildPluginSupervisor } from '../../../scripts/build-plugin-supervisor.mjs'
import { serviceLogFile } from '../src/main/logging/log'
import { PLUGIN_HOST_SCRIPTS } from '../src/main/plugins/node-runtime'
import { PluginWorkspaceLease } from '../src/main/plugins/supervisor/client'
import { createPluginSupervisorLauncher } from '../src/main/plugins/supervisor/launcher'

let root = ''
/** Every service this test's launches reported ready, whether or not an attach then succeeded. */
async function servicePids(): Promise<number[]> {
  const launches = join(root, 'global/supervisor-launches')
  const pids: number[] = []
  for (const name of await readdir(launches).catch(() => [])) {
    const said = await readFile(join(launches, name, 'service.json'), 'utf8').catch(() => null)
    if (said !== null) pids.push((JSON.parse(said) as { pid: number }).pid)
  }
  return pids
}
const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
async function stopped(pid: number): Promise<void> {
  if (running(pid)) process.kill(pid)
  const deadline = Date.now() + 30_000
  while (running(pid) && Date.now() < deadline) await new Promise((done) => setTimeout(done, 50))
  expect(running(pid)).toBe(false)
}
afterEach(async () => {
  if (!root) return
  for (const pid of await servicePids()) await stopped(pid)
  await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
  root = ''
})

// The real bundled service, ended abruptly with a plugin run it never proved stopped, must recover
// that run and start again. A made-up run in a throwaway folder; its job was never created.
it.runIf(process.platform === 'win32')(
  'the bundled plugin service recovers a run it never proved stopped and starts again',
  async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'fictional-bundled-recovery-')))
    const resourcesRoot = join(root, 'resources')
    const workspaceRoot = join(root, 'workspace')
    for (const folder of ['plugin-node', 'plugin-host', 'plugin-supervisor'])
      await mkdir(join(resourcesRoot, folder), { recursive: true })
    await mkdir(workspaceRoot)
    await copyFile(process.execPath, join(resourcesRoot, 'plugin-node/node.exe'))
    await writeFile(
      join(resourcesRoot, 'plugin-node/runtime.json'),
      JSON.stringify({
        arch: process.arch,
        format: 1,
        platform: process.platform,
        sha256: 'a'.repeat(64),
        version: process.versions.node,
      }),
    )
    await writeFile(join(resourcesRoot, 'plugin-node/LICENSE'), 'fictional')
    for (const name of PLUGIN_HOST_SCRIPTS)
      await copyFile(
        resolve(__dirname, '../resources/plugin-host', name),
        join(resourcesRoot, 'plugin-host', name),
      )
    await buildPluginSupervisor(join(resourcesRoot, 'plugin-supervisor/entry.cjs'))

    const global = join(root, 'global')
    const attach = () =>
      PluginWorkspaceLease.attach({
        root: global,
        workspaceRoot,
        generation: randomUUID(),
        build: 'fictional-build',
        launch: createPluginSupervisorLauncher({
          root: global,
          workspaceRoots: [workspaceRoot],
          resourcesRoot,
        }),
      })
    const first = await attach()
    const [service] = await servicePids()
    first.abandon()
    await stopped(service!)

    const runId = randomUUID()
    const nonce = randomUUID()
    const run = join(global, 'host/runs', runId)
    await mkdir(run, { recursive: true })
    const record = {
      format: 1,
      runId,
      pluginId: 'fictional',
      releaseDigest: 'f'.repeat(64),
      guardianPid: 40000,
      groups: [[40001, '123456789']],
    }
    await writeFile(join(run, 'process.json'), JSON.stringify(record))
    await writeFile(
      join(run, 'job-ready.json'),
      JSON.stringify({
        ...record,
        nonce,
        state: 'assigned-ready',
        job: { name: `Local\\BroCrew.Plugin.${nonce}` },
      }),
    )

    const second = await attach().catch(async (error: unknown) => {
      // The reason is only in the service's own log, which goes with the folder.
      console.log(await readFile(serviceLogFile(global), 'utf8').catch(() => 'no service log'))
      throw error
    })
    // The recovered run was proven stopped, so the new service no longer keeps it.
    expect(await readdir(join(global, 'host/runs'))).not.toContain(runId)
    second.abandon()
  },
  300_000,
)
