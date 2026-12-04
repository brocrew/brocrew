import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { afterEach, expect, it, vi } from 'vitest'
import { CALL_RECEIPT_CAPABILITY } from '../../../plugins/shared/call-receipts'
import { liveGroupMembers } from '../resources/plugin-host/process-groups.mjs'
import { createSupervisorLifecycle } from '../src/main/plugins/lifecycle/supervisor'
import { createPluginNodeHost } from '../src/main/plugins/node-host'
import { pluginNodeHostServerSource } from './fixtures/plugin-node-host-server'
import { pluginNodeRuntimeFixture } from './lib/plugin-node-runtime-fixture'
import { cleanupLifecycleFixtures, fixture, projection } from './plugin-lifecycle-fixtures'
import { manifestFor, packageFixture, payload } from './plugin-package-fixtures'
import { supervisorFixtures } from './plugin-supervisor-fixtures'

// The Linux window check runs on a private Xvfb display. Headless lanes check the same process.
const x11 = process.env.BROCREW_TEST_X11_WINDOW === '1'
const exec = promisify(execFile)
async function captureWindow(title: string) {
  const { stdout } = await exec('xwd', ['-silent', '-name', title], { encoding: 'buffer' })
  expect(stdout.length).toBeGreaterThan(100) // The XWD header alone is 100 bytes.
  return stdout
}

const supervisors = supervisorFixtures()
afterEach(async () => {
  await supervisors.cleanup()
  await cleanupLifecycleFixtures()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it.skipIf(process.platform === 'win32').each(['capable', 'legacy'] as const)(
  'applies idle grace to a %s host with a panel-opened browser before any agent route',
  async (kind) => {
    const ipc = await supervisors.fixture()
    let now = 0
    const grace = 600_000
    const owner = await ipc.start({ now: () => now, idleGraceMs: grace })
    const app = await ipc.attach()
    const f = await fixture()
    const files = payload()
    const capabilities =
      kind === 'capable' ? { experimental: { [CALL_RECEIPT_CAPABILITY]: {} } } : {}
    files.set(
      'dist/recipe.mjs',
      Buffer.from(
        pluginNodeHostServerSource.replace(
          'capabilities:{}',
          'capabilities:' + JSON.stringify(capabilities),
        ),
      ),
    )
    const manifest = manifestFor(files)
    manifest.id = 'chrome'
    manifest.platforms = [f.opts.target]
    manifest.server!.adminPath = '/v1'
    const pkg = packageFixture({ manifest, files })
    const { runtime } = await pluginNodeRuntimeFixture(ipc.folder)
    const browserExecutable = join(ipc.folder, 'fictional-browser')
    const title = 'Fictional-panel-' + kind
    const command = x11 ? 'xeyes -geometry 100x64 -title ' + title : '/bin/sleep 180'
    await writeFile(browserExecutable, '#!/bin/sh\nexec ' + command + '\n', { mode: 0o700 })
    vi.stubEnv('BROCREW_CHROME_EXECUTABLE', browserExecutable)
    const host = createPluginNodeHost({ root: join(ipc.folder, 'host'), runtime })
    const starts = vi.spyOn(host, 'start')
    const inventory = vi.spyOn(Client.prototype, 'listTools')
    const connects = vi.spyOn(Client.prototype, 'connect')
    const { controller } = await createSupervisorLifecycle({
      lifecycle: { ...f.opts, catalogue: pkg, download: async () => pkg.archive },
      host,
      owner,
      personKey: 'a'.repeat(64),
      read: async () => ({}),
    })
    const panel = await controller.attach(projection().sink)
    await controller.install(panel, 'chrome')
    const run = await starts.mock.results[0]!.value
    const ready = await run.ready()
    const admin = ready.admin()
    const launch = await fetch(admin.url + '/launch', { headers: admin.headers })
    expect(launch.ok).toBe(true)
    const { pid } = (await launch.json()) as { pid: number }
    expect(await liveGroupMembers(ready.serverPid)).toContain(pid)
    const windowImage = x11
      ? await vi.waitFor(() => captureWindow(title), { timeout: 5000 })
      : undefined
    await controller.detach(panel)
    await app.close()
    now += grace - 1
    await owner.tick()
    if (kind === 'capable') {
      if (windowImage) expect((await captureWindow(title)).equals(windowImage)).toBe(true)
      const returning = await ipc.attach()
      const reopened = await controller.attach(projection().sink)
      expect(starts).toHaveBeenCalledTimes(1)
      expect(await liveGroupMembers(ready.serverPid)).toContain(pid)
      if (windowImage) expect((await captureWindow(title)).equals(windowImage)).toBe(true)
      await controller.detach(reopened)
      await returning.close()
      now += grace
      await owner.tick()
    }
    await expect(run.exited).resolves.toEqual({ exited: true })
    expect(await liveGroupMembers(ready.serverPid)).toEqual([])
    if (windowImage) await expect(captureWindow(title)).rejects.toThrow()
    expect(inventory).not.toHaveBeenCalled()
    expect(connects).toHaveBeenCalledTimes(1)
  },
  30_000,
)
