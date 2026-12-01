// Exercise shipped service bytes with fresh data, the production argv, and an owned child handle.
import { preparePluginTools, callPluginTools } from './packaged-plugin-tools'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { lstat, mkdir, readFile, rmdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { SOCKET_PATH_BYTES, pluginSocketPath } from '../src/main/plugins/socket-path'
import {
  PluginWorkspaceLease,
  pluginWorkspaceIdentity,
  supervisorRequest,
} from '../src/main/plugins/supervisor/client'
import { SupervisorStorage } from '../src/main/plugins/supervisor/storage'
import { LaunchConfig } from '../src/main/plugins/supervisor/launch-format'
import { preparePluginNodeRuntime, runtimeFiles } from '../src/main/plugins/node-runtime'
import {
  digest,
  immutableFile,
  privateChild,
  privateRoot,
  sourceBytes,
} from '../src/main/plugins/node-host-files'
import {
  observePluginSupervisorLaunch,
  recordPluginStartupFailure,
} from '../src/main/plugins/startup-failure'

/** With `deepRoot`, the plugin root is too deep for its sockets, so they must sit in the cache folder. */
export async function smoke(
  resources: string,
  scratch: string,
  packages?: string,
  deepRoot = false,
) {
  const root = await privateRoot(join(scratch, 'p'))
  const workspace = join(scratch, 'w')
  await mkdir(workspace, { mode: 0o700 })
  const runtime = await preparePluginNodeRuntime({
    resourcesRoot: resources,
    durableRoot: join(root, 'runtimes'),
  })
  const { node } = await runtimeFiles(runtime)
  const bytes = await sourceBytes(join(resources, 'plugin-supervisor/entry.cjs'), 16 * 1024 * 1024)
  const entry = join(await privateChild(root, `supervisor-entries/${digest(bytes)}`), 'entry.cjs')
  await immutableFile(entry, bytes)
  const directory = await privateChild(root, `supervisor-launches/${randomUUID()}`)
  const lifecycle = packages ? await preparePluginTools(root, scratch, packages) : undefined
  const input = Buffer.from(
    JSON.stringify(
      LaunchConfig.parse({
        format: 1,
        lifecycle,
        root,
        workspaceRoots: [workspace],
        runtime: { directory: dirname(node), id: runtime.id },
      }),
    ),
  )
  const configPath = join(directory, 'launch.json')
  await immutableFile(configPath, input)
  const child = spawn(node, [entry, configPath, digest(input)], {
    cwd: root,
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
    env: {
      ...process.env,
      ...(process.platform === 'win32'
        ? { USERPROFILE: root, TEMP: scratch, TMP: scratch }
        : { HOME: root }),
    },
  })
  const diagnostic = observePluginSupervisorLaunch(child)
  let spawnError: Error | undefined
  let ended = false
  const closed = new Promise<void>((resolve) => {
    child.once('error', (error) => {
      spawnError = error
    })
    child.once('close', () => {
      ended = true
      resolve()
    })
  })
  const waitForExit = async (within: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        closed,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, within)
        }),
      ])
      return ended
    } finally {
      clearTimeout(timer)
    }
  }
  // The driver can time out independently of readiness; stop only this owned child handle.
  const interrupted = () => {
    child.kill('SIGTERM')
  }
  process.on('SIGTERM', interrupted)
  process.on('SIGINT', interrupted)
  let lease: PluginWorkspaceLease | undefined
  try {
    // The smoke driver must report a stalled fixture and tear down its own child.
    const until = performance.now() + (process.platform === 'win32' ? 60_000 : 30_000)
    let ready = false
    while (performance.now() < until) {
      if (spawnError) throw spawnError
      if (ended || child.exitCode !== null || child.signalCode !== null) {
        await diagnostic.drainUntil(until)
        throw diagnostic()
      }
      try {
        const receipt = JSON.parse(await readFile(join(directory, 'service.json'), 'utf8'))
        assert.equal(receipt.ready, true)
        assert.equal(receipt.pid, child.pid)
        ready = true
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    if (!ready) throw diagnostic()
    lease = await PluginWorkspaceLease.attach({
      root,
      workspaceRoot: workspace,
      generation: randomUUID(),
      build: 'packaged-service-smoke',
      launch: async () => {
        throw new Error('shipped service exited before attachment')
      },
    })
    // Observe the live shipped process after startup, then require an authenticated response.
    await new Promise((resolve) => setTimeout(resolve, 1000))
    assert.equal(ended, false, 'packaged plugin service exited after readiness')
    await lease.renew()
    if (lifecycle)
      await callPluginTools(root, directory, lifecycle, lease, pluginWorkspaceIdentity(workspace))
    assert.equal(ended, false, 'packaged plugin service exited during tool calls')
    if (deepRoot) await checkSocketsAreInTheCacheFolder(root, Boolean(lifecycle))
    const epoch = lease.epoch
    assert.equal(await lease.close(), true, 'packaged plugin service did not release its lease')
    lease = undefined
    assert.equal(ended, false, 'packaged plugin service exited before idle grace')
    assert.equal(child.exitCode, null, 'packaged plugin service exited before idle grace')
    assert.equal(child.signalCode, null, 'packaged plugin service was killed before idle grace')
    const storage = new SupervisorStorage(root, [workspace], false)
    try {
      const owner = storage.read()
      assert.ok(owner, 'packaged plugin service lost its owner record')
      assert.equal(owner.epoch, epoch, 'packaged plugin service changed owner after release')
      assert.equal(owner.phase, 'accepting', 'packaged plugin service did not enter idle grace')
      assert.deepEqual(
        await supervisorRequest(storage, owner, { kind: 'stop-if-idle' }),
        { stopping: true },
        'packaged plugin service did not accept the idle full stop',
      )
    } finally {
      storage.close()
    }
    assert.equal(
      await waitForExit(5000),
      true,
      'packaged plugin service did not exit after full stop',
    )
    assert.equal(child.exitCode, 0)
    if (deepRoot) await checkSocketsAreGone(root, Boolean(lifecycle))
    console.log(
      `[plugin-service-check] ${packages ? 'plugin calls' : 'lifecycle only (plugin calls not requested)'}: ready, alive, authenticated, drained and exited`,
    )
  } catch (error) {
    recordPluginStartupFailure('service-start', error)
    console.error(error)
    throw error
  } finally {
    try {
      await lease?.close()
    } finally {
      try {
        if (!ended) {
          child.kill('SIGTERM')
          if (!(await waitForExit(5000))) child.kill('SIGKILL')
          assert.equal(await waitForExit(5000), true, 'smoke-owned service cleanup unproved')
        }
      } finally {
        process.off('SIGTERM', interrupted)
        process.off('SIGINT', interrupted)
      }
    }
  }
}

/** The sockets of a too-deep root live in a private folder of their own, and are really listening. */
async function checkSocketsAreInTheCacheFolder(root: string, personControl: boolean) {
  const sockets = socketsOf(personControl)
  for (const [folder, name] of sockets) {
    assert.ok(
      Buffer.byteLength(join(root, folder, name)) > SOCKET_PATH_BYTES,
      'the plugin root is meant to be too deep for the socket under it',
    )
    const socket = pluginSocketPath(root, folder, name)
    assert.ok(!socket.startsWith(root), `${name} was not moved out of the plugin root`)
    assert.ok(Buffer.byteLength(socket) <= SOCKET_PATH_BYTES, `${name} path is too long`)
    assert.ok((await lstat(socket)).isSocket(), `${name} is not listening`)
    assert.equal(
      (await stat(dirname(socket))).mode & 0o777,
      0o700,
      'the socket folder is not private',
    )
    console.log(`[plugin-service-check] ${name}: ${socket.length} bytes, folder mode 700`)
  }
}

/** After the service exits its sockets are gone; the empty folder is this check's to remove, and only if it is empty. */
async function checkSocketsAreGone(root: string, personControl: boolean) {
  const sockets = socketsOf(personControl)
  for (const [folder, name] of sockets)
    await assert.rejects(lstat(pluginSocketPath(root, folder, name)), { code: 'ENOENT' })
  await rmdir(dirname(pluginSocketPath(root, 'supervisor', 'owner.sock')))
  console.log('[plugin-service-check] sockets removed with the service')
}

function socketsOf(personControl: boolean) {
  const sockets: Array<readonly ['supervisor' | 'person-control', 'owner.sock' | 'person.sock']> = [
    ['supervisor', 'owner.sock'],
  ]
  if (personControl) sockets.push(['person-control', 'person.sock'])
  return sockets
}
