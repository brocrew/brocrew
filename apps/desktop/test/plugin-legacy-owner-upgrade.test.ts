import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { PluginWorkspaceLease } from '../src/main/plugins/supervisor/client'
import { createPluginSupervisorLauncher } from '../src/main/plugins/supervisor/launcher'
import { PluginSupervisor } from '../src/main/plugins/supervisor/owner'
import { OWNER_WIRE } from '../src/main/plugins/supervisor/protocol'
import { SupervisorStorage } from '../src/main/plugins/supervisor/storage'
import { bundleAWorker } from './helpers/bundle-a-worker'

let parent = ''
let child: ChildProcess | undefined
let owner: PluginSupervisor | undefined
let lease: PluginWorkspaceLease | undefined
afterEach(async () => {
  vi.restoreAllMocks()
  await lease?.close()
  await owner?.shutdown()
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit')
    child.kill('SIGKILL')
    await exited
  }
  if (parent) await rm(parent, { recursive: true, force: true })
})

it('leaves a running wire-1 owner alone and takes over after its lock is released', async () => {
  parent = await realpath(
    await mkdtemp(join(process.platform === 'win32' ? tmpdir() : '/tmp', 'legacy-owner-')),
  )
  const root = join(parent, 'p'),
    workspaceRoot = join(parent, 'w')
  await mkdir(workspaceRoot)
  const storage = new SupervisorStorage(root, [workspaceRoot], true)
  const previous = {
    version: 1 as const,
    epoch: randomUUID(),
    phase: 'accepting' as const,
    wire: { ...OWNER_WIRE, major: 1 },
  }
  const worker = await bundleAWorker(
    'test/fixtures/owner-lock-supervisor.child.ts',
    parent,
    'lock.cjs',
  )
  storage.write(previous)
  const lock = storage.lock
  storage.close()

  const holder = spawn(process.execPath, [worker, lock, 'hold'], {
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  child = holder
  const oldExit = once(holder, 'exit')
  expect(String((await once(holder.stdout, 'data'))[0]).trim()).toBe('held')
  const launchFolder = join(root, 'supervisor-launches', 'old')
  await mkdir(launchFolder, { recursive: true })
  await writeFile(
    join(launchFolder, 'service.json'),
    JSON.stringify({ format: 1, ready: true, pid: holder.pid }),
  )

  const signal = vi.spyOn(process, 'kill')
  const launcher = createPluginSupervisorLauncher({
    root,
    workspaceRoots: [workspaceRoot],
    resourcesRoot: join(parent, 'missing-resources'),
  })
  await expect(launcher()).rejects.toMatchObject({ code: 'unavailable' })
  expect(signal.mock.calls.some(([pid]) => pid === holder.pid)).toBe(false)

  const recoverPrevious = vi.fn(async () => true)
  const launch = vi.fn(async () => {
    owner = await PluginSupervisor.start({ root, workspaceRoots: [workspaceRoot], recoverPrevious })
  })
  const attach = () =>
    PluginWorkspaceLease.attach({
      root,
      workspaceRoot,
      build: 'new-build',
      generation: randomUUID(),
      launch,
    })
  await expect(attach()).rejects.toMatchObject({ code: 'incompatible' })
  expect(launch).toHaveBeenCalledOnce()
  expect(recoverPrevious).not.toHaveBeenCalled()
  expect(holder.exitCode).toBeNull()
  expect(holder.signalCode).toBeNull()

  holder.stdin.write('release\n')
  expect(await oldExit).toEqual([0, null])
  lease = await attach()
  expect(launch).toHaveBeenCalledTimes(2)
  expect(recoverPrevious).toHaveBeenCalledOnce()
  expect(recoverPrevious).toHaveBeenCalledWith(previous)
  expect(lease.epoch).not.toBe(previous.epoch)
  expect(lease.features).toEqual(OWNER_WIRE.features)
}, 30_000)
