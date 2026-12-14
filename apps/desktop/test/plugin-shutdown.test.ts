import { afterEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PluginSupervisor } from '../src/main/plugins/supervisor/owner'
import { PluginWorkspaceLease } from '../src/main/plugins/supervisor/client'
import { createSupervisorLifecycle } from '../src/main/plugins/lifecycle/supervisor'
import { connectPluginSettings } from '../src/main/plugins/lifecycle/settings-client'
import type { createPluginNodeHost, PluginNodeProcess } from '../src/main/plugins/node-host'
import { PluginHostMessages } from '../src/main/plugins/node-host-messages'
import { manifestFor, packageFixture, catalogueBytes } from './plugin-package-fixtures'
import type { LifecycleRuntime } from '../src/main/plugins/lifecycle/types'
import { pluginFailureCause } from '../src/main/plugins/startup-failure'
import {
  cleanupLifecycleFixtures,
  deferred,
  fixture,
  projection,
  reopenLifecycleFixture,
} from './plugin-lifecycle-fixtures'

const closes: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close().catch(() => undefined)
  await cleanupLifecycleFixtures()
})
function inertHost() {
  const runs: {
    process: PluginNodeProcess
    exit: ReturnType<typeof deferred<{ exited: boolean }>>
  }[] = []
  const host = {
    messages: new PluginHostMessages(),
    start: vi.fn(async () => {
      const exit = deferred<{ exited: boolean }>()
      const process: PluginNodeProcess = {
        runId: randomUUID(),
        receiptPath: '/fictional-not-read/exit.json',
        exited: exit.promise,
        stop: vi.fn(async () => {
          exit.resolve({ exited: true })
          return { exited: true }
        }),
        async ready() {
          return {
            serverPid: 404941,
            origin: 'http://127.0.0.1:1',
            mcp: () => ({ url: '', headers: { Authorization: '' } }),
            admin: () => ({ url: '', headers: { Authorization: '' } }),
          }
        },
      }
      runs.push({ process, exit })
      return process
    }),
    removePackage: vi.fn(async () => {}),
  }
  return { runs, host: host as unknown as ReturnType<typeof createPluginNodeHost> }
}

function exitingRuntime(exited: Promise<void>, stop = async () => {}): LifecycleRuntime {
  return {
    previousOwnerClean: async () => true,
    removeCode: async () => {},
    async start() {
      return {
        runId: randomUUID(),
        exited,
        ready: async () => ({
          serverPid: 404941,
          origin: 'http://127.0.0.1:1',
          mcp: () => ({ url: '', headers: { Authorization: '' } }),
          admin: () => ({ url: '', headers: { Authorization: '' } }),
        }),
        stop,
      }
    },
  }
}

describe.skipIf(process.platform === 'win32')(
  'installed plugin shutdown, scratch roots and inert host',
  () => {
    async function attached(f: Awaited<ReturnType<typeof fixture>>, state = f.state) {
      // The owner's drain steps, so a failed shutdown says which step failed.
      const drain: string[] = []
      const owner = await PluginSupervisor.start({
        root: f.root,
        workspaceRoots: [f.workspace],
        tickEvery: 10,
        drainWithin: 1000,
        traceDrain: ({ stage, state, cause }) =>
          drain.push(`${stage}:${state}${cause ? ` (${cause})` : ''}`),
      })
      closes.push(() => owner.shutdown())
      const lease = await PluginWorkspaceLease.attach({
        root: f.root,
        workspaceRoot: f.workspace,
        generation: randomUUID(),
        build: 'fictional-build',
      })
      closes.push(() => lease.close())
      const fake = inertHost()
      const service = await createSupervisorLifecycle({
        owner,
        host: fake.host,
        lifecycle: { ...f.opts, state },
        personKey: 'a'.repeat(64),
        read: async () => ({}),
      })
      closes.push(() => service.close())
      const sink = projection()
      // Same stable workspace ID on reopen; no app, browser or provider is launched.
      const stableSink = { ...sink.sink, workspaceId: f.local.sink.workspaceId }
      const client = await connectPluginSettings({
        path: service.path,
        personKey: 'a'.repeat(64),
        root: f.root,
        target: f.opts.target,
        catalogue: f.opts.catalogue,
        projection: stableSink,
        propose: () => {},
      })
      closes.push(() => client.close())
      return { owner, lease, service, client, fake, drain, sink: { ...sink, sink: stableSink } }
    }
    async function phase(root: string) {
      return JSON.parse(await readFile(join(root, 'supervisor/owner.json'), 'utf8')).phase
    }
    it('settles a failed synthetic lifecycle exit instead of leaving child-proofs pending forever', async () => {
      const f = await fixture()
      const run = await attached(f)
      // No host processes exist. The synthetic bridge child is still an exit witness.
      expect(run.fake.runs).toHaveLength(0)
      const clean = vi
        .spyOn(run.service.controller, 'shutdownBlockers')
        .mockReturnValue(['fictional lifecycle cleanup is unproven'])
      try {
        expect(await run.owner.shutdown()).toBe(false)
        await expect.poll(() => phase(f.root), { timeout: 1500 }).toBe('blocked')
        // Failure must never become a stopped record or release admission to a successor.
        await expect(
          PluginSupervisor.start({ root: f.root, workspaceRoots: [f.workspace] }),
        ).rejects.toMatchObject({ code: 'busy' })
      } finally {
        clean.mockRestore()
      }
    })
    it('quits an installed running plugin cleanly and a fresh owner/controller returns Running', async () => {
      const f = await fixture()
      const first = await attached(f)
      await first.client.install('chrome')
      const installed = f.state.exportActivation().entries[0]!
      expect(await first.client.catalogue()).toMatchObject([{ installed: true, state: 'Running' }])
      await first.client.close()
      expect(await first.lease.close()).toBe(true)
      expect(await phase(f.root)).toBe('stopped')
      expect(f.state.exportActivation().entries[0]?.installId).toBe(installed.installId)
      const state = reopenLifecycleFixture(f)
      const second = await attached(f, state)
      expect(await second.client.catalogue()).toMatchObject([{ installed: true, state: 'Running' }])
      expect(second.fake.runs).toHaveLength(1)
      expect(state.exportActivation().entries[0]?.installId).toBe(installed.installId)
      await second.client.close()
      expect(await second.lease.close()).toBe(true)
    })
    it('positive host exit before a delayed bridge clean check is still a clean intentional quit', async () => {
      const f = await fixture()
      const run = await attached(f)
      await run.client.install('chrome')
      const ack = deferred<boolean>()
      const revoke = vi.spyOn(run.sink.sink, 'revoke').mockImplementation(() => ack.promise)
      const closing = run.owner.shutdown()
      await vi.waitFor(() => expect(revoke).toHaveBeenCalled())
      await expect(run.fake.runs[0]!.process.exited).resolves.toEqual({ exited: true })
      await Promise.resolve() // Let the lifecycle's exit observer run before the bridge finishes.
      ack.resolve(true)
      expect(await closing).toBe(true)
      expect(await phase(f.root)).toBe('stopped')
      expect(run.service.controller.cleanForShutdown()).toBe(true)
    })
    it('revokes every shared person consumer after the intentional plugin exit', async () => {
      const f = await fixture()
      const run = await attached(f)
      await run.client.install('chrome')
      const secondSink = { ...projection().sink, workspaceId: f.local.sink.workspaceId }
      const second = await connectPluginSettings({
        path: run.service.path,
        personKey: 'a'.repeat(64),
        root: f.root,
        target: f.opts.target,
        catalogue: f.opts.catalogue,
        projection: secondSink,
        propose: () => {},
      })
      closes.push(() => second.close())
      const ack = deferred<boolean>()
      const firstRevoke = vi.spyOn(run.sink.sink, 'revoke').mockImplementation(() => ack.promise)
      const secondRevoke = vi.spyOn(secondSink, 'revoke').mockImplementation(() => ack.promise)
      const closing = run.owner.shutdown()
      try {
        await vi.waitFor(() => {
          expect(firstRevoke).toHaveBeenCalled()
          expect(secondRevoke).toHaveBeenCalled()
        })
        await expect(run.fake.runs[0]!.process.exited).resolves.toEqual({ exited: true })
        ack.resolve(true)
        expect(await closing).toBe(true)
        expect(await phase(f.root)).toBe('stopped')
      } finally {
        ack.resolve(true)
        await closing.catch(() => undefined)
      }
    })
    it('ends an unresponsive intentional-exit consumer within the owner deadline', async () => {
      const f = await fixture()
      const run = await attached(f)
      await run.client.install('chrome')
      const ack = deferred<boolean>(),
        asked = deferred<void>()
      vi.spyOn(run.sink.sink, 'revoke').mockImplementation(() => {
        asked.resolve()
        return ack.promise
      })
      // The owner ends a silent consumer at 75% of its budget and gives up at 100%. On real timers,
      // one runner stall across both fired them in the same turn, so the deadline judged the
      // consumer before its teardown could run (card 393). Here only the owner's first deadline
      // fires, and the teardown it starts runs on real I/O.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const closing = run.owner.shutdown()
      try {
        await asked.promise
        await vi.advanceTimersToNextTimerAsync()
        expect(await closing, run.drain.join(', ')).toBe(true)
        expect(await phase(f.root)).toBe('stopped')
        expect(run.service.controller.cleanForShutdown()).toBe(true)
      } finally {
        vi.useRealTimers()
        ack.resolve(true)
        await closing.catch(() => undefined)
      }
    })
    it('drain waits for acknowledged cleanup of an already exited run', async () => {
      const exit = deferred<void>(),
        ack = deferred<boolean>(),
        stopped = deferred<void>()
      const f = await fixture({
        runtime: exitingRuntime(exit.promise, async () => {
          stopped.resolve()
        }),
      })
      await f.controller.install(f.handle, 'chrome')
      const revoke = vi.spyOn(f.local.sink, 'revoke').mockImplementation(() => ack.promise)
      exit.resolve()
      await vi.waitFor(() => expect(revoke).toHaveBeenCalled())
      expect((await f.controller.status()).cleanupPending).toEqual(['chrome'])
      const draining = f.controller.drain()
      let settled = false
      void draining.then(
        () => {
          settled = true
        },
        () => {
          settled = true
        },
      )
      try {
        await stopped.promise
        await new Promise<void>((resolve) => setImmediate(resolve))
        expect(settled).toBe(false)
        ack.resolve(true)
        await expect(draining).resolves.toBeUndefined()
        expect(f.controller.cleanForShutdown()).toBe(true)
      } finally {
        ack.resolve(true)
        await draining.catch(() => undefined)
      }
    })
    it('a proven crash ends its cleanup even when a consumer is still winding down', async () => {
      // The old rule waited for every consumer's revoke answer; that left a dead plugin
      // Unavailable for good and refused the service's shutdown (0.2.5, 22:02).
      const exit = deferred<void>()
      const f = await fixture({ runtime: exitingRuntime(exit.promise) })
      await f.controller.install(f.handle, 'chrome')
      const revoke = vi.spyOn(f.local.sink, 'revoke').mockResolvedValue(false)
      exit.resolve()
      await vi.waitFor(() => expect(revoke).toHaveBeenCalled())
      await vi.waitFor(async () => expect((await f.controller.status()).cleanupPending).toEqual([]))
      // Cleanup is complete, but this crashed run stays denied until the owner is replaced.
      expect((await f.controller.status()).cards[0]?.state).toBe('Unavailable')
      expect(
        f.controller.admitted(f.handle, 'chrome', f.state.exportActivation().entries[0]!.installId),
      ).toBe(false)
      expect(f.controller.agentAttachments(f.local.sink.workspaceId)).toEqual([])
      expect(f.controller.cleanForShutdown()).toBe(true)
      await expect(f.controller.drain()).resolves.toBeUndefined()
    })
    it('a refused shutdown names what blocks it, down to the plugin and its missing proof', async () => {
      const exit = deferred<void>()
      const f = await fixture({ runtime: exitingRuntime(exit.promise) })
      await f.controller.install(f.handle, 'chrome')
      exit.reject(new Error('fictional exit witness lost'))
      await vi.waitFor(async () =>
        expect((await f.controller.status()).cleanupPending).toEqual(['chrome']),
      )
      expect((await f.controller.status()).cards[0]?.state).toBe('Unavailable')
      expect(f.controller.cleanForShutdown()).toBe(false)
      expect(f.controller.shutdownBlockers()).toEqual(['chrome has not proven its cleanup'])
      const refusal = await f.controller.drain().then(
        () => undefined,
        (error: unknown) => error,
      )
      expect(refusal).toMatchObject({ code: 'cleanup-pending' })
      // The drain log's cause line carries it, not a bare "cleanup-pending".
      expect(pluginFailureCause(refusal)).toContain('chrome: its exit was not proven')
      expect(pluginFailureCause(refusal)).toContain('fictional exit witness lost')
    })
    it('uninstall completes when a consumer refuses or never answers its revoke', async () => {
      const f = await fixture()
      await f.controller.install(f.handle, 'chrome')
      vi.spyOn(f.local.sink, 'revoke').mockRejectedValue(new Error('fictional consumer gone'))
      await f.controller.uninstall(f.handle, 'chrome')
      expect(f.state.exportActivation().entries).toEqual([])
      expect(f.state.inspect().pending).toBeNull()
      expect(f.events).toContain('remove-code')
      expect((await f.controller.status()).cleanupPending).toEqual([])
    })
    it('a proven crash drains the shared owner and its successor starts while another plugin stays running', async () => {
      const f = await fixture()
      const manifest = manifestFor()
      manifest.id = 'whatsapp'
      manifest.skills = []
      manifest.platforms = [f.opts.target]
      const other = packageFixture({ manifest })
      f.opts.catalogue = catalogueBytes({ format: 1, entries: [f.pkg.release, other.release] })
      f.opts.download = async (release) => (release.id === 'chrome' ? f.pkg.archive : other.archive)
      const first = await attached(f)
      let closed = false
      try {
        await first.client.install('chrome')
        await first.client.install('whatsapp')
        const installations = f.state
          .exportActivation()
          .entries.map(({ pluginId, installId }) => [pluginId, installId])
          .sort()
        const revoke = vi.spyOn(first.sink.sink, 'revoke')
        first.fake.runs[0]!.exit.resolve({ exited: true })
        await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith('chrome', expect.any(String)))
        await vi.waitFor(async () =>
          expect((await first.service.controller.status()).cleanupPending).toEqual([]),
        )
        expect(await first.client.catalogue()).toMatchObject([
          { id: 'chrome', installed: true, state: 'Unavailable' },
          { id: 'whatsapp', installed: true, state: 'Running' },
        ])
        expect(
          first.service.controller
            .agentAttachments(f.local.sink.workspaceId)
            .map((one) => one.installation.pluginId),
        ).toEqual(['whatsapp'])
        expect(first.fake.runs[1]!.process.stop).not.toHaveBeenCalled()
        await first.client.close()
        expect(await first.lease.close()).toBe(true)
        closed = true
        expect(await phase(f.root)).toBe('stopped')
        const state = reopenLifecycleFixture(f)
        const second = await attached(f, state)
        expect(await second.client.catalogue()).toMatchObject([
          { id: 'chrome', installed: true, state: 'Running' },
          { id: 'whatsapp', installed: true, state: 'Running' },
        ])
        expect(second.fake.runs).toHaveLength(2)
        expect(
          state
            .exportActivation()
            .entries.map(({ pluginId, installId }) => [pluginId, installId])
            .sort(),
        ).toEqual(installations)
        await second.client.close()
        expect(await second.lease.close()).toBe(true)
      } finally {
        // A failing base run must still release its inert fixture owner through the normal API.
        if (!closed) await first.client.uninstall('chrome').catch(() => undefined)
      }
    })
    it('keeps the person bridge open for a crash revoke pending at last-lease drain', async () => {
      const f = await fixture()
      const first = await attached(f)
      await first.client.install('chrome')
      const ack = deferred<boolean>()
      const revoke = vi.spyOn(first.sink.sink, 'revoke').mockImplementationOnce(() => ack.promise)
      first.fake.runs[0]!.exit.resolve({ exited: true })
      await vi.waitFor(() => expect(revoke).toHaveBeenCalled())
      const closing = first.lease.close()
      let settled = false
      void closing.finally(() => {
        settled = true
      })
      try {
        await vi.waitFor(() => expect(first.fake.runs[0]!.process.stop).toHaveBeenCalled())
        await new Promise<void>((resolve) => setImmediate(resolve))
        expect(settled).toBe(false)
        await expect(first.client.catalogue()).resolves.toMatchObject([{ state: 'Unavailable' }])
        ack.resolve(true)
        expect(await closing).toBe(true)
        expect(await phase(f.root)).toBe('stopped')
        expect(first.service.controller.cleanForShutdown()).toBe(true)
        const state = reopenLifecycleFixture(f)
        const second = await attached(f, state)
        expect(await second.client.catalogue()).toMatchObject([{ state: 'Running' }])
        await second.client.close()
        expect(await second.lease.close()).toBe(true)
      } finally {
        ack.resolve(true)
        await closing.catch(() => undefined)
      }
    })
    it('ends an unresponsive person channel before the owner drain deadline', async () => {
      const f = await fixture()
      const first = await attached(f)
      await first.client.install('chrome')
      const ack = deferred<boolean>()
      const revoke = vi.spyOn(first.sink.sink, 'revoke').mockImplementationOnce(() => ack.promise)
      first.fake.runs[0]!.exit.resolve({ exited: true })
      await vi.waitFor(() => expect(revoke).toHaveBeenCalled())
      // The consumer intentionally never replies. The owner ends a silent consumer at 75% of its
      // one-second budget and gives up at 100%; on real timers one runner stall across both ran
      // them in the same turn, before the teardown (card 393). Here the shutdown's own long timers
      // (the cutoff and the deadlines) are held, and only the earliest, the cutoff, is fired. The
      // lease's 10 ms polls and all I/O stay real, so the teardown it starts runs at real speed.
      const realSetTimeout = globalThis.setTimeout
      const realClearTimeout = globalThis.clearTimeout
      const held = new Map<object, { run: () => void; ms: number }>()
      const setSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
        run: () => void,
        ms?: number,
        ...args: unknown[]
      ) => {
        if (ms === undefined || ms < 100)
          return Reflect.apply(realSetTimeout, globalThis, [run, ms, ...args])
        const handle = { ref: () => handle, unref: () => handle }
        held.set(handle, { run: () => run(), ms })
        return handle
      }) as unknown as typeof setTimeout)
      const clearSpy = vi.spyOn(globalThis, 'clearTimeout').mockImplementation(((handle: never) => {
        if (!held.delete(handle)) realClearTimeout(handle)
      }) as typeof clearTimeout)
      const closing = first.lease.close()
      try {
        // The owner notices the closed lease on its own real 10 ms tick, which starts its drain.
        while (first.drain.length === 0) await new Promise<void>((resolve) => setImmediate(resolve))
        const cutoff = [...held.values()].sort((a, b) => a.ms - b.ms)[0]
        expect(cutoff, `no long timer held: ${first.drain.join(', ')}`).toBeDefined()
        cutoff!.run()
        expect(
          await closing,
          `${first.drain.join(', ')}; held ${[...held.values()].map((one) => one.ms)}`,
        ).toBe(true)
        setSpy.mockRestore()
        clearSpy.mockRestore()
        expect(await phase(f.root)).toBe('stopped')
        await expect(first.client.catalogue()).rejects.toThrow()
        const state = reopenLifecycleFixture(f)
        const second = await attached(f, state)
        expect(await second.client.catalogue()).toMatchObject([{ state: 'Running' }])
        await second.client.close()
        expect(await second.lease.close()).toBe(true)
      } finally {
        setSpy.mockRestore()
        clearSpy.mockRestore()
        ack.resolve(true)
        await closing.catch(() => undefined)
      }
    })
    it('acknowledges a proven exit arriving at the drain boundary before closing person control', async () => {
      const f = await fixture()
      const run = await attached(f)
      await run.client.install('chrome')
      const entered = deferred<void>(),
        release = deferred<void>(),
        ack = deferred<boolean>()
      const process = run.fake.runs[0]!
      vi.mocked(process.process.stop).mockImplementation(async () => {
        entered.resolve()
        await release.promise
        process.exit.resolve({ exited: true })
        return { exited: true }
      })
      const revoke = vi.spyOn(run.sink.sink, 'revoke').mockImplementationOnce(() => ack.promise)
      const closing = run.owner.shutdown()
      try {
        await entered.promise
        process.exit.resolve({ exited: true })
        release.resolve()
        await vi.waitFor(() => expect(revoke).toHaveBeenCalled())
        ack.resolve(true)
        expect(await closing).toBe(true)
        expect(await phase(f.root)).toBe('stopped')
      } finally {
        release.resolve()
        ack.resolve(true)
        await closing.catch(() => undefined)
      }
    })
    it.each(['failed acknowledgement', 'unproved exit'] as const)(
      'closes person control and attempts every child stop after a crash with %s',
      async (failure) => {
        const f = await fixture()
        const run = await attached(f)
        await run.client.install('chrome')
        const revoke = vi
          .spyOn(run.sink.sink, 'revoke')
          .mockResolvedValue(failure !== 'failed acknowledgement')
        run.fake.runs[0]!.exit.resolve({ exited: failure !== 'unproved exit' })
        await vi.waitFor(() => expect(revoke).toHaveBeenCalled())
        if (failure === 'unproved exit') {
          await expect(run.service.controller.drain()).rejects.toMatchObject({
            code: 'cleanup-pending',
          })
          expect(await run.owner.shutdown()).toBe(false)
        } else {
          // The consumer's false answer cannot veto the exact host's proven exit.
          await expect(run.service.controller.drain()).resolves.toBeUndefined()
          expect(await run.owner.shutdown()).toBe(true)
        }
        await expect(run.client.catalogue()).rejects.toThrow()
        expect(run.fake.runs[0]!.process.stop).toHaveBeenCalled()
        expect(run.service.controller.cleanForShutdown()).toBe(failure !== 'unproved exit')
        expect(await phase(f.root)).toBe(failure === 'unproved exit' ? 'blocked' : 'stopped')
      },
    )
    it('intentional drain cannot turn an unproved exact-run exit into clean shutdown', async () => {
      let rejectExit!: (error: Error) => void
      const exit = new Promise<void>((_resolve, reject) => {
        rejectExit = reject
      })
      const f = await fixture({ runtime: exitingRuntime(exit) })
      await f.controller.install(f.handle, 'chrome')
      const draining = f.controller.drain()
      const refused = expect(draining).rejects.toMatchObject({ code: 'cleanup-pending' })
      await Promise.resolve()
      expect(f.controller.cleanForShutdown()).toBe(false)
      rejectExit(new Error('fictional unknown exit'))
      await refused
      expect(f.controller.cleanForShutdown()).toBe(false)
      expect((await f.controller.status()).cleanupPending).toEqual(['chrome'])
    })
  },
)
