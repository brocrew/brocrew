import { snapshotPath } from './helpers/plugin-state-snapshot'
import { genericUiFixture } from './plugin-ui-fixtures'
import { pluginSha256 } from '../src/main/plugins/package-digests'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, writeFile, readFile, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createConnection } from 'node:net'
import { once } from 'node:events'
import { downloadPluginArchive } from '../src/main/plugins/lifecycle/download'
import { randomUUID } from 'node:crypto'
import { connectPluginSettings } from '../src/main/plugins/lifecycle/settings-client'
import {
  servePersonPluginControl,
  connectPersonPluginControl,
} from '../src/main/plugins/lifecycle/person-control'
import { Command } from '../src/main/plugins/supervisor/protocol'
import { PluginLifecycleController } from '../src/main/plugins/lifecycle/controller'
import { sharedLifecycleWorkspaces } from '../src/main/plugins/lifecycle/workspaces'
import { LifecycleEffects } from '../src/main/plugins/lifecycle/files'

import { packageFixture, fictionalPublicKey, signed } from './plugin-package-fixtures'

import {
  fixture,
  projection,
  deferred,
  cleanupLifecycleFixtures,
} from './plugin-lifecycle-fixtures'
const subscriptions: Array<() => void> = []
afterEach(async () => {
  for (const stop of subscriptions.splice(0)) stop()
  vi.unstubAllGlobals()
  await cleanupLifecycleFixtures()
})

async function afterConsumerChange(
  controller: PluginLifecycleController,
  workspaceId: string,
  ready: () => boolean,
): Promise<void> {
  const done = deferred<void>()
  const check = () => {
    if (ready()) done.resolve()
  }
  const stop = controller.onHostChanged((changed) => {
    if (changed === workspaceId) check()
  })
  subscriptions.push(stop)
  try {
    check()
    await done.promise
  } finally {
    stop()
  }
}

// Global owner-only storage has no Windows backend yet; these are fictional POSIX folders.
describe.skipIf(process.platform === 'win32')(
  'person plugin lifecycle, inert process peers',
  () => {
    it('verifies the catalogue before exposing a controller', async () => {
      await expect(
        fixture({ catalogue: { bytes: Buffer.from('{}'), signature: Buffer.alloc(64) } }),
      ).rejects.toMatchObject({ code: 'unavailable' })
    })
    it('downloads, verifies, journals, stages and checks readiness before activation', async () => {
      const f = await fixture()
      const id = randomUUID()
      expect((await f.controller.status()).cards).toEqual([
        {
          id: 'chrome',
          name: 'Chrome',
          installed: false,
          state: 'Available',
        },
      ])
      await f.controller.install(f.handle, 'chrome', id)
      const active = f.state.exportActivation().entries[0]!
      expect(f.events).toEqual(['deny', 'download', 'start', 'ready'])
      expect(f.state.inspect().operations[0]!.status).toBe('completed')
      expect(f.controller.admitted(f.handle, 'chrome', active.installId)).toBe(true)
      await f.controller.install(f.handle, 'chrome', id)
      expect(f.starts()).toBe(1)
      expect(f.downloads()).toBe(1)
      expect(f.state.inspect().guards[0]!.installId).toBe(active.installId)
    })
    it('admits a new global installation into every live workspace without a reopen', async () => {
      const f = await fixture()
      const second = projection()
      const other = await f.controller.attach(second.sink)
      await f.controller.install(f.handle, 'chrome')
      const installId = f.state.exportActivation().entries[0]!.installId
      expect(f.controller.admitted(other, 'chrome', installId)).toBe(true)
    })
    it('reads legacy skill declarations without using them as an install admission rule', async () => {
      const f = await fixture({}, true, 'fictional-bakery')
      await f.controller.install(f.handle, 'fictional-bakery')
      const active = f.state.exportActivation().entries[0]!
      expect(active.pluginId).toBe('fictional-bakery')
      expect(f.starts()).toBe(1)
      expect(f.controller.admitted(f.handle, 'fictional-bakery', active.installId)).toBe(true)
      expect(
        await readFile(join(f.root, 'package-vault', active.release.archiveSha256, 'archive')),
      ).toEqual(f.pkg.archive)
    })
    it('a reattached workspace uses the current run while its old handle stays invalid', async () => {
      const f = await fixture()
      await f.controller.install(f.handle, 'chrome')
      const active = f.state.currentInstallation('chrome')!
      const current = f.controller.agentAttachments(f.local.sink.workspaceId)[0]!.current
      await f.controller.detach(f.handle)
      const fresh = await f.controller.attach(f.local.sink)
      await afterConsumerChange(f.controller, f.local.sink.workspaceId, () =>
        f.controller.admitted(fresh, 'chrome', active.installId),
      )
      expect(f.controller.admitted(fresh, 'chrome', active.installId)).toBe(true)
      expect(f.controller.admitted(f.handle, 'chrome', active.installId)).toBe(false)
      expect(current()).toBe(false)
      expect(f.starts()).toBe(1)
    })
    it('a failed consumer revoke cannot retain a removed installation', async () => {
      const f = await fixture()
      await f.controller.install(f.handle, 'chrome')
      const active = f.state.currentInstallation('chrome')!
      const current = f.controller.agentAttachments(f.local.sink.workspaceId)[0]!.current
      f.local.failRevoke()
      await expect(f.controller.uninstall(f.handle, 'chrome')).resolves.toBeUndefined()
      expect(f.controller.admitted(f.handle, 'chrome', active.installId)).toBe(false)
      expect(current()).toBe(false)
      expect(f.events).toContain('revoke')
      expect(f.events).toContain('remove-code')
      expect(f.state.inspect().pending).toBeNull()
      expect((await f.controller.status()).cards[0]?.state).toBe('Available')
      expect(f.controller.cleanForShutdown()).toBe(true)
    })
    it('a workspace reopened after removal cannot expose the removed installation', async () => {
      const f = await fixture()
      await f.controller.install(f.handle, 'chrome')
      const active = f.state.currentInstallation('chrome')!
      await f.controller.uninstall(f.handle, 'chrome')
      await f.controller.detach(f.handle)
      const fresh = await f.controller.attach(f.local.sink)
      expect(f.state.currentInstallation('chrome')).toBeNull()
      expect(f.controller.admitted(fresh, 'chrome', active.installId)).toBe(false)
      expect(f.controller.agentAttachments(f.local.sink.workspaceId)).toEqual([])
    })
    it('removes legacy package code while preserving data for both packages and issuing no domain cleanup', async () => {
      const shown = (events: string[]) =>
        events.filter((one) => /^(log-out|stop$|remove-code$|remove-data)/.test(one))
      const f = await fixture({}, false, 'whatsapp')
      await f.controller.install(f.handle, 'whatsapp')
      f.events.length = 0
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          f.events.push(`log-out ${url}`)
          return new Response('{}', { status: 200 })
        }),
      )
      await f.controller.uninstall(f.handle, 'whatsapp')
      expect(shown(f.events)).toEqual(['stop', 'remove-code'])
      const c = await fixture()
      await c.controller.install(c.handle, 'chrome')
      c.events.length = 0
      await c.controller.uninstall(c.handle, 'chrome')
      expect(shown(c.events)).toEqual(['stop', 'remove-code'])
    })
    it('refuses altered download bytes without a prepared install or process', async () => {
      const f = await fixture({ download: async () => Buffer.from('fictional altered archive') })
      await expect(f.controller.install(f.handle, 'chrome')).rejects.toMatchObject({
        code: 'unavailable',
      })
      expect(f.starts()).toBe(0)
      expect(f.state.inspect().guards).toEqual([])
    })
    it.each(['prepared', 'staged', 'ready'] as const)(
      'unwinds a failed first install at %s without leaving an active installation',
      async (point) => {
        const f = await fixture({
          fault: (at) => {
            if (at === point) throw new Error('fictional interrupted install')
          },
        })
        await expect(f.controller.install(f.handle, 'chrome')).rejects.toMatchObject({
          code: 'unavailable',
        })
        expect(f.state.inspect().pending).toBeNull()
        expect(f.state.exportActivation().entries).toEqual([])
        expect(f.state.inspect().guards[0]!.phase).toBe('removed')
        expect(f.controller.agentAttachments(f.local.sink.workspaceId)).toEqual([])
        expect(f.events).toContain('remove-code')
      },
    )
    it('a lost response after atomic activation retains the committed installation and retries without allocation', async () => {
      const f = await fixture({
        fault(point) {
          if (point === 'activated') throw new Error('fictional response loss after commit')
        },
      })
      const operationId = randomUUID()
      await expect(f.controller.install(f.handle, 'chrome', operationId)).resolves.toBeUndefined()
      const active = f.state.exportActivation().entries[0]!
      expect(f.controller.admitted(f.handle, 'chrome', active.installId)).toBe(true)
      const sequence = f.state.inspect().sequence
      await f.controller.install(f.handle, 'chrome', operationId)
      expect(f.state.inspect().sequence).toBe(sequence)
      expect(f.starts()).toBe(1)
    })
    it('readiness failure is cleaned before abort, never offered as installed', async () => {
      const f = await fixture()
      f.failReady()
      await expect(f.controller.install(f.handle, 'chrome')).rejects.toMatchObject({
        code: 'unavailable',
      })
      expect(f.events.indexOf('stop')).toBeGreaterThan(f.events.indexOf('ready'))
      expect(f.state.exportActivation().entries).toEqual([])
    })
    it('denies before awaiting uninstall, tombstones before cleanup, and keeps mutable data', async () => {
      const f = await fixture()
      await f.controller.install(f.handle, 'chrome')
      const before = f.state.exportActivation().entries[0]!,
        sentinel = join(f.root, 'profiles-and-downloads')
      await writeFile(sentinel, 'fictional kept data')
      f.events.length = 0
      const removing = f.controller.uninstall(f.handle, 'chrome')
      expect(f.events[0]).toBe('deny')
      expect(f.controller.admitted(f.handle, 'chrome', before.installId)).toBe(false)
      await removing
      expect(f.state.inspect().guards[0]!.phase).toBe('removed')
      expect(f.events.indexOf('remove-code')).toBeGreaterThan(f.events.indexOf('stop'))
      expect(f.events).toContain('revoke')
      expect(await readFile(sentinel, 'utf8')).toBe('fictional kept data')
      expect((await f.controller.status()).cards[0]!.state).toBe('Available')
    })
    it('an unproved stop still revokes every workspace and retains the denying pending floor and code', async () => {
      const f = await fixture()
      await f.controller.install(f.handle, 'chrome')
      const second = projection(f.events)
      await f.controller.attach(second.sink)
      f.events.length = 0
      f.failStop()
      await expect(f.controller.uninstall(f.handle, 'chrome')).rejects.toMatchObject({
        code: 'cleanup-pending',
      })
      expect(f.events.filter((one) => one === 'revoke')).toHaveLength(2)
      expect(f.events).not.toContain('remove-code')
      expect(f.state.inspect().guards[0]!.phase).toBe('removed')
      expect(f.state.inspect().pending).not.toBeNull()
      expect((await f.controller.status()).cleanupPending).toEqual(['chrome'])
    })
    it('a removal whose stop failed retries by itself on a later list, and Install works again', async () => {
      let clock = 1_000_000
      const f = await fixture({ now: () => clock })
      await f.controller.install(f.handle, 'chrome')
      f.failStop()
      await expect(f.controller.uninstall(f.handle, 'chrome')).rejects.toMatchObject({
        code: 'cleanup-pending',
      })
      expect((await f.controller.status()).cards[0]!.state).toBe('Unavailable')
      f.failStop(false)
      clock += 5_000
      await f.controller.status() // This read starts the retry.
      await vi.waitFor(async () =>
        expect(await f.controller.status()).toMatchObject({
          cards: [{ state: 'Available', installed: false }],
          cleanupPending: [],
        }),
      )
      expect(f.state.inspect().pending).toBeNull()
      expect(f.controller.cleanForShutdown()).toBe(true)
      await f.controller.install(f.handle, 'chrome')
      expect((await f.controller.status()).cards[0]!.state).toBe('Running')
    })
    it('a retry waits for a stop that hangs outside the state lock, so lists still answer', async () => {
      let clock = 1_000_000
      let stop = async (): Promise<void> => {
        throw new Error('fictional unproved exit')
      }
      const f = await fixture({
        now: () => clock,
        runtime: {
          previousOwnerClean: async () => true,
          removeCode: async () => {},
          async start() {
            return {
              runId: randomUUID(),
              exited: new Promise<void>(() => {}),
              ready: async () => ({
                serverPid: 404941,
                origin: 'http://127.0.0.1:1',
                mcp: () => ({ url: '', headers: { Authorization: '' } }),
                admin: () => ({ url: '', headers: { Authorization: '' } }),
              }),
              stop: () => stop(),
            }
          },
        },
      })
      await f.controller.install(f.handle, 'chrome')
      await expect(f.controller.uninstall(f.handle, 'chrome')).rejects.toMatchObject({
        code: 'cleanup-pending',
      })
      await f.controller.status()
      const held = deferred<void>()
      stop = () => held.promise
      clock += 5_000
      await f.controller.status() // This read starts the retry, whose stop now hangs.
      const listed = await Promise.race([
        f.controller.status().then(() => 'listed'),
        new Promise((resolve) => setTimeout(() => resolve('waiting'), 1_000)),
      ])
      expect(listed).toBe('listed')
      held.resolve()
      await vi.waitFor(async () =>
        expect((await f.controller.status()).cards[0]!.state).toBe('Available'),
      )
      expect(f.state.inspect().pending).toBeNull()
    })
    it('a cleanup that clears another way leaves no stale retry for the next one', async () => {
      let clock = 1_000_000
      const f = await fixture({ now: () => clock })
      await f.controller.install(f.handle, 'chrome')
      f.failStop()
      await expect(f.controller.uninstall(f.handle, 'chrome')).rejects.toMatchObject({
        code: 'cleanup-pending',
      })
      await f.controller.status() // A retry is now due 5 s later.
      f.failStop(false)
      await f.controller.uninstall(f.handle, 'chrome') // The person's second press finishes it.
      expect((await f.controller.status()).cleanupPending).toEqual([])
      clock += 10_000
      await f.controller.install(f.handle, 'chrome')
      f.failStop()
      await expect(f.controller.uninstall(f.handle, 'chrome')).rejects.toMatchObject({
        code: 'cleanup-pending',
      })
      f.events.length = 0
      await f.controller.status() // Seen for the first time: its retry is 5 s away, not due.
      await f.controller.status()
      expect(f.events).not.toContain('stop')
    })
    it('a cleanup with no unfinished operation takes no retry round of the state lock', async () => {
      let clock = 1_000_000
      let exit!: () => void
      const stop = vi.fn(async () => {})
      const removeData = vi.fn(async () => {})
      const f = await fixture({
        now: () => clock,
        runtime: {
          previousOwnerClean: async () => true,
          removeCode: async () => {},
          removeData,
          async start() {
            return {
              runId: randomUUID(),
              exited: new Promise<void>((_, reject) => {
                exit = () => reject(new Error('fictional unexpected exit'))
              }),
              ready: async () => ({
                serverPid: 404941,
                origin: 'http://127.0.0.1:1',
                mcp: () => ({ url: '', headers: { Authorization: '' } }),
                admin: () => ({ url: '', headers: { Authorization: '' } }),
              }),
              stop,
            }
          },
        },
      })
      await f.controller.install(f.handle, 'chrome')
      exit()
      await vi.waitFor(async () =>
        expect((await f.controller.status()).cleanupPending).toEqual(['chrome']),
      )
      clock += 5_000
      const selected = snapshotPath(join(f.root, 'state'))
      const before = await readFile(selected)
      const lock = vi.spyOn(f.state, 'withExclusive')
      const prepare = vi.spyOn(f.state, 'prepare')
      const effect = vi.spyOn(LifecycleEffects.prototype, 'write')
      const start = vi.spyOn(f.opts.runtime, 'start')
      const removeCode = vi.spyOn(f.opts.runtime, 'removeCode')
      const downloads = f.downloads()
      try {
        expect((await f.controller.status()).cleanupPending).toEqual(['chrome'])
        expect((await f.controller.status()).cleanupPending).toEqual(['chrome'])
        expect(f.state.inspect().pending).toBeNull()
        expect(lock).not.toHaveBeenCalled()
        expect(prepare).not.toHaveBeenCalled()
        expect(effect).not.toHaveBeenCalled()
        expect(start).not.toHaveBeenCalled()
        expect(removeCode).not.toHaveBeenCalled()
        expect(removeData).not.toHaveBeenCalled()
        expect(stop).not.toHaveBeenCalled()
        expect(f.downloads()).toBe(downloads)
        expect(await readFile(snapshotPath(join(f.root, 'state')))).toEqual(before)
      } finally {
        lock.mockRestore()
        prepare.mockRestore()
        effect.mockRestore()
        start.mockRestore()
        removeCode.mockRestore()
      }
    })
    it('a removal left unfinished never blocks a drain, and the next owner finishes it', async () => {
      let stopFails = true
      const f = await fixture({
        runtime: {
          previousOwnerClean: async () => true,
          removeCode: async () => {},
          async start() {
            let exit!: () => void
            const exited = new Promise<void>((resolve) => {
              exit = resolve
            })
            return {
              runId: randomUUID(),
              exited,
              ready: async () => ({
                serverPid: 404941,
                origin: 'http://127.0.0.1:1',
                mcp: () => ({ url: '', headers: { Authorization: '' } }),
                admin: () => ({ url: '', headers: { Authorization: '' } }),
              }),
              stop: async () => {
                if (stopFails) throw new Error('fictional unproved exit')
                exit()
              },
            }
          },
        },
      })
      await f.controller.install(f.handle, 'chrome')
      await expect(f.controller.uninstall(f.handle, 'chrome')).rejects.toMatchObject({
        code: 'cleanup-pending',
      })
      stopFails = false
      await f.controller.drain()
      expect(f.controller.cleanForShutdown()).toBe(true)
      expect(f.state.inspect().pending).not.toBeNull()
      const next = await PluginLifecycleController.open(f.opts)
      expect(f.state.inspect().pending).toBeNull()
      expect((await next.status()).cards).toMatchObject([{ state: 'Available', installed: false }])
    })
    it('trusted drain keeps observing a run whose positive exit arrives after twenty seconds', async () => {
      const exit = deferred<void>()
      const f = await fixture({
        runtime: {
          previousOwnerClean: async () => true,
          removeCode: async () => {},
          async start() {
            return {
              runId: randomUUID(),
              exited: exit.promise,
              stop: async () => {},
              ready: async () => ({
                serverPid: 404941,
                origin: 'http://127.0.0.1:1',
                mcp: () => ({ url: '', headers: { Authorization: '' } }),
                admin: () => ({ url: '', headers: { Authorization: '' } }),
              }),
            }
          },
        },
      })
      await f.controller.install(f.handle, 'chrome')
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      let settled = false
      const drainResult = f.controller.drain()
      const draining = drainResult.then(
        () => {
          settled = true
        },
        () => {
          settled = true
        },
      )
      try {
        await vi.advanceTimersByTimeAsync(20_001)
        expect(settled).toBe(false)
      } finally {
        vi.useRealTimers()
        exit.resolve()
        await draining
      }
      await expect(drainResult).resolves.toBeUndefined()
      expect(f.controller.cleanForShutdown()).toBe(true)
    })
    it('a workspace returning after reinstall admits B while callbacks for A stay stale', async () => {
      const f = await fixture()
      await f.controller.install(f.handle, 'chrome')
      const old = projection()
      const oldHandle = await f.controller.attach(old.sink)
      const installA = f.state.currentInstallation('chrome')!
      await afterConsumerChange(f.controller, old.sink.workspaceId, () =>
        f.controller.admitted(oldHandle, 'chrome', installA.installId),
      )
      const currentA = f.controller.agentAttachments(old.sink.workspaceId)[0]!.current
      expect(currentA()).toBe(true)
      await f.controller.detach(oldHandle)
      await f.controller.uninstall(f.handle, 'chrome')
      await f.controller.install(f.handle, 'chrome')
      const installB = f.state.currentInstallation('chrome')!
      expect(installB.installId).not.toBe(installA.installId)
      const fresh = await f.controller.attach(old.sink)
      await afterConsumerChange(f.controller, old.sink.workspaceId, () =>
        f.controller.admitted(fresh, 'chrome', installB.installId),
      )
      expect(f.controller.admitted(fresh, 'chrome', installB.installId)).toBe(true)
      expect(f.controller.admitted(fresh, 'chrome', installA.installId)).toBe(false)
      expect(f.controller.admitted(oldHandle, 'chrome', installB.installId)).toBe(false)
      expect(currentA()).toBe(false)
    })
    it('reopens a pending first install only with clean predecessor proof, then unwinds it', async () => {
      const f = await fixture({
        fault: (point) => {
          if (point === 'ready') throw new Error('fictional interruption')
        },
      })
      f.failStop()
      await expect(f.controller.install(f.handle, 'chrome')).rejects.toThrow()
      expect(f.state.inspect().pending).not.toBeNull()
      const refused = await PluginLifecycleController.open({
        ...f.opts,
        runtime: { ...f.opts.runtime, previousOwnerClean: async () => false },
      })
      expect((await refused.status()).cleanupPending).toEqual(['chrome'])
      expect(f.state.inspect().pending).not.toBeNull()
      f.failStop(false)
      const recovered = await PluginLifecycleController.open(f.opts)
      expect(f.state.inspect().pending).toBeNull()
      expect(f.state.exportActivation().entries).toEqual([])
      expect((await recovered.status()).cards[0]!.installed).toBe(false)
    })
    it('the Settings seam installs/configures/uninstalls over separate person authority and awaits UI teardown', async () => {
      const f = await fixture({ appVersion: '1.0.0' }, false, 'fictional-bakery')
      const pkg = genericUiFixture({ target: f.opts.target })
      const source = join(f.parent, 'fictional-page.tar')
      await writeFile(source, pkg.archive)
      const start = f.opts.runtime.start
      f.opts.runtime.start = async (spec) => {
        const run = await start(spec)
        await spec.onStarted?.({ pluginId: spec.package.manifest.id, runId: run.runId })
        return run
      }
      const callTool = vi.fn(async () => ({ content: [], structuredContent: { recipes: [] } }))
      f.controller.bindGenericTools({
        listTools: async () => [],
        callTool,
        cancelTool: async () => ({ cancelled: false, completed: true }),
      })
      await f.controller.detach(f.handle)
      const key = 'a'.repeat(64)
      const bridge = await servePersonPluginControl({
        root: f.root,
        key,
        controller: f.controller,
      })
      let client: Awaited<ReturnType<typeof connectPluginSettings>> | undefined
      try {
        const local = projection(f.events)
        client = await connectPluginSettings({
          path: bridge.path,
          personKey: key,
          root: f.root,
          pinnedPublicKey: fictionalPublicKey,
          target: f.opts.target,
          appVersion: '1.0.0',
          catalogue: f.opts.catalogue,
          download: f.opts.download,
          projection: local.sink,
        })
        expect((await client.catalogue())[0]?.state).toBe('Available')
        await client.install(source)
        expect((await client.catalogue())[0]?.state).toBe('Running')
        const screen = await client.screen('fictional-bakery')
        expect(screen.verified.manifest.id).toBe('fictional-bakery')
        expect(
          await screen.tools.callTool(
            'bakery_snapshot',
            {},
            'read-current',
            new AbortController().signal,
          ),
        ).toEqual({
          status: 'result',
          result: { content: [], structuredContent: { recipes: [] } },
        })
        expect(callTool).toHaveBeenCalledOnce()
        const destroyed = deferred<void>()
        screen.onInvalidate(() => destroyed.promise)
        let settled = false
        const uninstall = client.uninstall('fictional-bakery').then(() => {
          settled = true
        })
        try {
          await vi.waitFor(() => expect(f.events).toContain('remove-code'))
          expect(screen.current(screen.binding)).toBe(false)
          expect(settled).toBe(false)
        } finally {
          destroyed.resolve()
          await uninstall
        }
        expect(f.events).toContain('remove-code')
        expect((await client.catalogue())[0]?.state).toBe('Available')
        expect(f.controller.agentAttachments(local.sink.workspaceId)).toEqual([])
      } finally {
        await client?.close()
        await bridge.close()
      }
    })
    it.each([true, false, null])(
      'carries only the closed priority fact %s through the person Settings channel',
      async (priorityClamped) => {
        const f = await fixture()
        const start = f.opts.runtime.start.bind(f.opts.runtime)
        f.opts.runtime.start = async (spec) => {
          const run = await start(spec)
          return { ...run, ready: async () => ({ ...(await run.ready()), priorityClamped }) }
        }
        await f.controller.detach(f.handle)
        const key = 'a'.repeat(64)
        const bridge = await servePersonPluginControl({
          root: f.root,
          key,
          controller: f.controller,
        })
        let client: Awaited<ReturnType<typeof connectPluginSettings>> | undefined
        try {
          client = await connectPluginSettings({
            path: bridge.path,
            personKey: key,
            root: f.root,
            pinnedPublicKey: fictionalPublicKey,
            target: f.opts.target,
            catalogue: f.opts.catalogue,
            download: f.opts.download,
            projection: projection().sink,
          })
          expect((await client.catalogue())[0]).not.toHaveProperty('priorityClamped')
          await client.install('chrome')
          expect((await client.catalogue())[0]).toMatchObject({
            state: 'Running',
            installed: true,
            priorityClamped,
          })
        } finally {
          await client?.close()
          await bridge.close()
        }
      },
    )
    it('a Settings call waiting over 30 s for the state lock keeps its channel', async () => {
      const f = await fixture()
      await f.controller.detach(f.handle)
      const key = 'a'.repeat(64)
      const bridge = await servePersonPluginControl({
        root: f.root,
        key,
        controller: f.controller,
      })
      let client: Awaited<ReturnType<typeof connectPluginSettings>> | undefined
      const held = deferred<void>()
      try {
        client = await connectPluginSettings({
          path: bridge.path,
          personKey: key,
          root: f.root,
          pinnedPublicKey: fictionalPublicKey,
          target: f.opts.target,
          catalogue: f.opts.catalogue,
          download: f.opts.download,
          projection: projection().sink,
        })
        // An Install of over 30 s holds the lock while this list waits behind it.
        const holding = f.state.withExclusive(() => held.promise)
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const listed = client.catalogue()
        await vi.advanceTimersByTimeAsync(31_000)
        held.resolve()
        await holding
        expect((await listed)[0]?.state).toBe('Available')
      } finally {
        held.resolve()
        vi.useRealTimers()
        await client?.close()
        await bridge.close()
      }
    })
    it('a person channel lost while its plugin runs ends only that consumer', async () => {
      const f = await fixture()
      await f.controller.detach(f.handle)
      const key = 'a'.repeat(64)
      const bridge = await servePersonPluginControl({
        root: f.root,
        key,
        controller: sharedLifecycleWorkspaces(f.controller),
      })
      const workspaceId = randomUUID()
      const consumer = () =>
        connectPersonPluginControl({ path: bridge.path, key, handle: async () => true })
      const first = await consumer()
      await first.call({ kind: 'attach', workspaceId })
      await first.call({ kind: 'install', pluginId: 'chrome', operationId: randomUUID() })
      expect(f.controller.agentAttachments(workspaceId)).toHaveLength(1)
      first.close() // Lost: no detach, and nobody left to answer a revoke.
      await new Promise((resolve) => setTimeout(resolve, 50))
      const second = await consumer()
      try {
        await second.call({ kind: 'attach', workspaceId })
        await expect(
          second.call({ kind: 'uninstall', pluginId: 'chrome', operationId: randomUUID() }),
        ).resolves.toBe(true)
        expect(await second.call({ kind: 'list-v2' })).toMatchObject([{ state: 'Available' }])
      } finally {
        second.close()
      }
      await expect(bridge.close()).resolves.toBeUndefined()
      expect(f.controller.cleanForShutdown()).toBe(true)
    })
    it('a person detach invalidates its routes without waiting for a consumer revoke', async () => {
      const f = await fixture()
      await f.controller.detach(f.handle)
      const key = 'a'.repeat(64)
      const bridge = await servePersonPluginControl({
        root: f.root,
        key,
        controller: sharedLifecycleWorkspaces(f.controller),
      })
      const consumer = await connectPersonPluginControl({
        path: bridge.path,
        key,
        handle: async () => false,
      })
      const workspaceId = randomUUID()
      await consumer.call({ kind: 'attach', workspaceId })
      await consumer.call({ kind: 'install', pluginId: 'chrome', operationId: randomUUID() })
      const current = f.controller.agentAttachments(workspaceId)[0]!.current
      expect(current()).toBe(true)
      await expect(consumer.call({ kind: 'detach' })).resolves.toBe(true)
      expect(current()).toBe(false)
      expect(f.controller.agentAttachments(workspaceId)).toEqual([])
      const consumerClosed = new Promise<void>((resolve) => consumer.onClose(resolve))
      await expect(bridge.close()).resolves.toBeUndefined()
      // The consumer learns of the close from its own socket, after the server has finished.
      await consumerClosed
      expect(consumer.open).toBe(false)
    })
    it('uses ordinary local packets while keeping supervisor and person method schemas distinct', async () => {
      const f = await fixture()
      await f.controller.detach(f.handle)
      const bridge = await servePersonPluginControl({
        root: f.root,
        key: 'a'.repeat(64),
        controller: f.controller,
      })
      const wrong = await connectPersonPluginControl({
        path: bridge.path,
        key: 'b'.repeat(64),
        handle: async () => true,
      })
      try {
        await expect(wrong.call({ kind: 'attach', workspaceId: randomUUID() })).resolves.toEqual({
          personProtocol: 2,
        })
        await expect(wrong.call({ kind: 'agent-routes' })).rejects.toMatchObject({
          code: 'unavailable',
        })
        await expect(wrong.call({ kind: 'screen', pluginId: 'chrome' })).rejects.toMatchObject({
          code: 'unavailable',
        })
        expect(
          Command.safeParse({ kind: 'install', pluginId: 'chrome', operationId: randomUUID() })
            .success,
        ).toBe(false)
        expect(f.starts()).toBe(0)
      } finally {
        wrong.close()
        await bridge.close()
      }
    })
    it('a signed empty catalogue cannot expose the Settings controller', async () => {
      const f = await fixture()
      const empty = signed({ format: 1, entries: [] })
      await expect(
        connectPluginSettings({
          path: join(process.platform === 'win32' ? tmpdir() : '/tmp', 'fictional-never-used.sock'),
          personKey: 'a'.repeat(64),
          root: f.root,
          pinnedPublicKey: fictionalPublicKey,
          target: f.opts.target,
          catalogue: empty,
          projection: f.local.sink,
        }),
      ).rejects.toMatchObject({ code: 'unavailable' })
    })
    it('a later uninstall press completes the original unfinished removal', async () => {
      const f = await fixture()
      await f.controller.install(f.handle, 'chrome')
      const operationId = randomUUID()
      f.failStop()
      await expect(f.controller.uninstall(f.handle, 'chrome', operationId)).rejects.toThrow()
      expect(f.state.operation(operationId)?.status).toBe('prepared')
      f.failStop(false)
      await f.controller.uninstall(f.handle, 'chrome', randomUUID())
      expect(f.state.inspect().pending).toBeNull()
      expect(f.state.operation(operationId)?.status).toBe('completed')
      expect(f.state.exportActivation().entries).toEqual([])
    })
    it('correlates ordinary frames and refuses a second attach on one person session', async () => {
      const f = await fixture()
      await f.controller.detach(f.handle)
      const key = 'a'.repeat(64)
      const bridge = await servePersonPluginControl({
        root: f.root,
        key,
        controller: f.controller,
      })
      const socket = createConnection(bridge.path)
      try {
        await once(socket, 'connect')
        const requestId = randomUUID()
        const frame =
          JSON.stringify({
            kind: 'call',
            id: requestId,
            value: { kind: 'attach', workspaceId: randomUUID() },
          }) + '\n'
        const response = once(socket, 'data')
        socket.write(frame)
        expect(JSON.parse(String((await response)[0]))).toMatchObject({
          kind: 'reply',
          id: requestId,
          ok: true,
        })
        const refused = once(socket, 'data')
        socket.write(frame)
        expect(JSON.parse(String((await refused)[0]))).toMatchObject({
          kind: 'reply',
          id: requestId,
          ok: false,
        })
        expect(f.starts()).toBe(0)
      } finally {
        socket.destroy()
        await bridge.close()
      }
    })
    it('refuses forged workspace handles', async () => {
      const f = await fixture()
      await expect(f.controller.install({} as typeof f.handle, 'chrome')).rejects.toMatchObject({
        code: 'unavailable',
      })
      expect(f.starts()).toBe(0)
    })
    it('a linked cache folder is refused and its outside target is never removed', async () => {
      const f = await fixture()
      const outside = join(f.parent, 'outside')
      await mkdir(outside, { mode: 0o700 })
      await writeFile(join(outside, 'sentinel'), 'kept')
      await mkdir(join(f.root, 'package-vault'), { mode: 0o700 })
      await symlink(outside, join(f.root, 'package-vault', f.pkg.release.archive.sha256))
      await expect(f.controller.install(f.handle, 'chrome')).rejects.toThrow()
      expect(await readFile(join(outside, 'sentinel'), 'utf8')).toBe('kept')
      expect(f.starts()).toBe(0)
    })
    it('an uninstall queued during a first install prevents late admission', async () => {
      const wait = deferred<Uint8Array>()
      const f = await fixture({ download: () => wait.promise })
      const installing = f.controller.install(f.handle, 'chrome')
      await new Promise((resolve) => setTimeout(resolve, 0))
      const removing = f.controller.uninstall(f.handle, 'chrome')
      wait.resolve(f.pkg.archive)
      await installing
      await removing
      expect(f.state.exportActivation().entries).toEqual([])
      expect(f.controller.agentAttachments(f.local.sink.workspaceId)).toEqual([])
    })
  },
)

describe('ordinary plugin download (portable inert responses)', () => {
  it('accepts normal decoded response bytes and checks the declared archive integrity', async () => {
    const pkg = packageFixture()
    const release = {
      ...pkg.release,
      archive: {
        ...pkg.release.archive,
        url: 'http://localhost:4567/fictional-package',
        size: 3,
        sha256: pluginSha256(Buffer.from('abc')),
      },
    }
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    fetcher.mockResolvedValueOnce(new Response('abc', { headers: { 'content-encoding': 'gzip' } }))
    expect(
      Buffer.from(await downloadPluginArchive(release, new AbortController().signal)).toString(),
    ).toBe('abc')
    expect(fetcher.mock.calls[0]?.[1]).not.toHaveProperty('redirect', 'manual')
    expect(fetcher.mock.calls[0]?.[1]).not.toHaveProperty('headers.Accept-Encoding', 'identity')
    for (const response of [new Response('abcd'), new Response('abd')]) {
      fetcher.mockResolvedValueOnce(response)
      await expect(downloadPluginArchive(release, new AbortController().signal)).rejects.toThrow()
    }
    fetcher.mockResolvedValueOnce(new Response('missing', { status: 404 }))
    await expect(downloadPluginArchive(release, new AbortController().signal)).rejects.toThrow()
  })
})

it.skipIf(process.platform === 'win32')(
  'negotiates tool health through Settings without adding fields to older list replies',
  async () => {
    let unavailable = false
    const f = await fixture({ toolsUnavailable: () => unavailable }, false, 'fictional-orchard')
    await f.controller.install(f.handle, 'fictional-orchard')
    const key = 'b'.repeat(64)
    const restartPlugin = vi.fn(async () => {
      unavailable = false
    })
    const service = await servePersonPluginControl({
      root: f.root,
      key,
      controller: sharedLifecycleWorkspaces(f.controller),

      restartPlugin,
    })
    const client = await connectPluginSettings({
      path: service.path,
      personKey: key,
      root: f.root,
      pinnedPublicKey: f.opts.pinnedPublicKey,
      target: f.opts.target,
      catalogue: f.opts.catalogue,
      download: f.opts.download,
      projection: projection().sink,
    })
    const legacy = await connectPersonPluginControl({
      path: service.path,
      key,
      handle: async () => true,
    })
    try {
      await legacy.call({
        kind: 'attach',
        workspaceId: randomUUID(),
        catalogueDigest: pluginSha256(f.opts.catalogue.bytes),
      })
      expect((await client.catalogue())[0]).not.toHaveProperty('toolsUnavailable')
      expect((await client.catalogue())[0]).not.toHaveProperty('canRestart')
      unavailable = true
      expect((await client.catalogue())[0]).toMatchObject({
        state: 'Running',
        toolsUnavailable: true,
        canRestart: true,
      })
      expect(
        ((await legacy.call({ kind: 'list-v2' })) as Record<string, unknown>[])[0],
      ).not.toHaveProperty('toolsUnavailable')
      expect(
        ((await legacy.call({ kind: 'list-v2' })) as Record<string, unknown>[])[0],
      ).not.toHaveProperty('canRestart')
      expect(
        Command.safeParse({ kind: 'restart-plugin', pluginId: 'fictional-orchard' }).success,
      ).toBe(false)
      expect(client.restartPlugin).toBeTypeOf('function')
      await client.restartPlugin!('fictional-orchard')
      expect(restartPlugin).toHaveBeenCalledWith('fictional-orchard')
      expect(
        ((await legacy.call({ kind: 'list' })) as Record<string, unknown>[])[0],
      ).not.toHaveProperty('toolsUnavailable')
      unavailable = false
      expect((await client.catalogue())[0]).not.toHaveProperty('toolsUnavailable')
    } finally {
      await legacy.call({ kind: 'detach' })
      legacy.close()
      await client.close()
      await service.close()
    }
  },
)
