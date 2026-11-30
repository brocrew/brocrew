import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  fixture,
  cleanupLifecycleFixtures,
  deferred,
  reopenLifecycleFixture,
  projection,
} from './plugin-lifecycle-fixtures'
import { catalogueBytes, packageFixture } from './plugin-package-fixtures'
import { diskBytes } from './helpers/plugin-disk-bytes'
import { PluginLifecycleController } from '../src/main/plugins/lifecycle/controller'
import { newerPluginVersion } from '../src/main/plugins/catalogue/newer-version'
import { servePersonPluginControl } from '../src/main/plugins/lifecycle/person-control'
import { connectPluginSettings } from '../src/main/plugins/lifecycle/settings-client'
import { pluginSha256 } from '../src/main/plugins/package-digests'
import { sharedLifecycleWorkspaces } from '../src/main/plugins/lifecycle/workspaces'
import { LifecycleEffects } from '../src/main/plugins/lifecycle/files'
import { PluginProfileLedger } from '../src/main/plugins/lifecycle/profile-ledger'

afterEach(async () => {
  await cleanupLifecycleFixtures()
  vi.unstubAllGlobals()
})
async function setup(repo = false) {
  const f = await fixture({}, 'whatsapp', {
    removal: { data: 'delete', note: 'Fictional local data is removed.' },
  })
  const old = packageFixture({ manifest: { ...f.pkg.manifest, version: '0.1.0' } })
  const next = packageFixture({ manifest: { ...f.pkg.manifest, version: '0.1.3' } })
  let offered = old
  const catalogueFor = (pkg: typeof old) => ({
    bytes: pkg.bytes,
  })
  f.opts.catalogue = catalogueFor(old)
  if (repo) {
    f.opts.repoCatalogueSha256 = pluginSha256(old.bytes)
  }
  const controller = repo ? await PluginLifecycleController.open(f.opts) : f.controller
  const local = repo ? projection(f.events) : f.local
  const handle = repo ? await controller.attach(local.sink) : f.handle
  f.opts.download = async (release) =>
    release.version === old.release.version ? old.archive : next.archive
  f.opts.refreshCatalogue = async () => ({
    catalogue: catalogueFor(offered),
    repoCatalogueSha256: repo ? pluginSha256(offered.bytes) : undefined,
    names: f.opts.names,
  })
  await controller.install(handle, 'whatsapp')
  const data = join(f.root, 'data', 'whatsapp')
  await mkdir(data, { recursive: true })
  await writeFile(join(data, 'login'), 'fictional-paired-phone')
  await writeFile(join(data, 'settings'), '{"fictionalGroup":true}')
  f.opts.runtime.removeData = async () => {
    throw new Error('Update must never delete data')
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw new Error('Update must never log out')
    }),
  )
  return {
    ...f,
    controller,
    handle,
    local,
    old,
    next,
    data,
    offer: async () => {
      offered = next
      await controller.refreshCatalogue(pluginSha256(next.bytes))
    },
  }
}
describe.skipIf(process.platform === 'win32')(
  'journaled plugin update with fictional data and inert runs',
  () => {
    it('keeps the login, settings, installation and other workspace; stops before starting the verified replacement', async () => {
      const f = await setup()
      const before = f.state.exportActivation().entries[0]!
      const ledger = new PluginProfileLedger(f.root)
      const revision = await ledger.reserve(before.installId, 0)
      const other = projection(f.events)
      const otherHandle = await f.controller.attach(other.sink)
      await f.offer()
      expect((await f.controller.status()).cards[0]).toMatchObject({
        installedVersion: '0.1.0',
        updateVersion: '0.1.3',
        uninstallDeletesData: true,
      })
      f.events.length = 0
      const operationId = randomUUID()
      await f.controller.update(f.handle, 'whatsapp', operationId)
      const after = f.state.exportActivation().entries[0]!
      expect(after).toMatchObject({
        installId: before.installId,
        configRevision: before.configRevision,
        releaseRevision: before.releaseRevision + 1,
        release: { version: '0.1.3' },
      })
      expect(after.incarnation).not.toBe(before.incarnation)
      expect(await readFile(join(f.data, 'login'), 'utf8')).toBe('fictional-paired-phone')
      expect(await readFile(join(f.data, 'settings'), 'utf8')).toBe('{"fictionalGroup":true}')
      expect(await ledger.revision(after.installId)).toBe(revision)
      expect(f.events.indexOf('stop')).toBeGreaterThanOrEqual(0)
      expect(f.events.indexOf('stop')).toBeLessThan(f.events.indexOf('start'))
      expect(f.starts()).toBe(2)
      expect(f.events).not.toContain('remove-code')
      expect(fetch).not.toHaveBeenCalled()
      expect(f.controller.admitted(f.handle, 'whatsapp', before.installId)).toBe(true)
      expect(f.controller.admitted(otherHandle, 'whatsapp', before.installId)).toBe(true)
      expect((await f.controller.status()).cards[0]?.updateVersion).toBeUndefined()
      const starts = f.starts()
      await f.controller.update(f.handle, 'whatsapp', operationId)
      expect(f.starts()).toBe(starts)
      await expect(f.controller.update(f.handle, 'whatsapp')).rejects.toThrow()
    })
    it('quit stops a replacement that enters readiness after drain begins', async () => {
      const f = await setup()
      const oldExit = deferred<void>()
      const stoppingOld = deferred<void>()
      const nextReady = deferred<never>()
      void nextReady.promise.catch(() => undefined)
      const nextExit = deferred<void>()
      const replacementReady = vi.fn(() => nextReady.promise)
      const stopReplacement = vi.fn(async () => {
        nextReady.reject(new Error('fictional replacement exited before readiness'))
        nextExit.resolve()
      })
      const originalStart = f.opts.runtime.start.bind(f.opts.runtime)
      // Reopen on the running old release with observable exit. The replacement
      // has no ready handshake and reports exit only when stopped.
      f.opts.runtime.start = async (input) => {
        const run = await originalStart(input)
        return input.package.manifest.version === f.old.release.version
          ? {
              ...run,
              exited: oldExit.promise,
              async stop() {
                stoppingOld.resolve()
                await oldExit.promise
              },
            }
          : { ...run, ready: replacementReady, exited: nextExit.promise, stop: stopReplacement }
      }
      const controller = await PluginLifecycleController.open(f.opts)
      const handle = await controller.attach(projection().sink)
      await f.offer()
      await controller.refreshCatalogue(pluginSha256(f.next.bytes))
      const updating = controller.update(handle, 'whatsapp')
      void updating.catch(() => undefined)
      let draining: Promise<void> | undefined
      try {
        await Promise.race([stoppingOld.promise, updating])
        draining = controller.drain()
        void draining.catch(() => undefined)
        oldExit.resolve()
        await vi.waitFor(() => expect(replacementReady).toHaveBeenCalledOnce())
        await vi.waitFor(() => expect(stopReplacement).toHaveBeenCalledOnce())
        await draining
        expect(controller.cleanForShutdown()).toBe(true)
        expect(f.state.inspect().pending?.request.consent.action).toBe('update')
      } finally {
        oldExit.resolve()
        // End the fake readiness even if the assertion failed before drain stopped it.
        nextReady.reject(new Error('fictional fixture finished'))
        nextExit.resolve()
        await Promise.allSettled([updating, draining])
      }
    })
    it.each(['staged', 'prepared', 'ready', 'activated'] as const)(
      'recovers after %s to one complete version without touching login or settings',
      async (point) => {
        const f = await setup()
        await f.offer()
        const before = f.state.exportActivation().entries[0]!
        f.opts.fault = (at) => {
          if (at === point) throw new Error('fictional interruption')
        }
        await f.controller.update(f.handle, 'whatsapp').catch(() => {})
        if (point !== 'staged' && point !== 'activated')
          expect((await f.controller.status()).cards[0]).toMatchObject({
            installed: true,
            state: 'Unavailable',
          })
        const state = reopenLifecycleFixture(f)
        const recovered = await PluginLifecycleController.open({
          ...f.opts,
          state,
          fault: undefined,
          download: async () => {
            throw new Error('Recovery must not download')
          },
        })
        const local = projection()
        const handle = await recovered.attach(local.sink)
        expect(state.inspect().pending).toBeNull()
        expect(state.exportActivation().entries).toHaveLength(1)
        const current = state.exportActivation().entries[0]!
        expect(current).toMatchObject({
          installId: before.installId,
          configRevision: before.configRevision,
          release: { version: point === 'staged' ? '0.1.0' : '0.1.3' },
        })
        expect(recovered.admitted(handle, 'whatsapp', before.installId)).toBe(true)
        expect(await readFile(join(f.data, 'login'), 'utf8')).toBe('fictional-paired-phone')
        expect(await readFile(join(f.data, 'settings'), 'utf8')).toBe('{"fictionalGroup":true}')
        expect(fetch).not.toHaveBeenCalled()
      },
    )
    it.each(['missing', 'committed'] as const)(
      'recovers the reserved update with a %s effect marker',
      async (marker) => {
        const f = await setup()
        await f.offer()
        const operationId = randomUUID()
        f.opts.fault = (point) => {
          if (point === 'prepared') throw new Error('fictional interruption')
        }
        await expect(f.controller.update(f.handle, 'whatsapp', operationId)).rejects.toThrow()
        const effects = await LifecycleEffects.open(f.root, false)
        if (marker === 'missing') await unlink(join(effects.folder, operationId + '.json'))
        else await effects.write({ ...(await effects.read(operationId))!, phase: 'committed' })
        const state = reopenLifecycleFixture(f)
        await PluginLifecycleController.open({
          ...f.opts,
          state,
          fault: undefined,
          download: async () => {
            throw new Error('Recovery must not download')
          },
        })
        expect(state.inspect().pending).toBeNull()
        expect(state.exportActivation().entries[0]?.release.version).toBe('0.1.3')
        expect(await readFile(join(f.data, 'login'), 'utf8')).toBe('fictional-paired-phone')
      },
    )
    it('keeps one replacement and the same data when two Settings clients update', async () => {
      const f = await setup()
      const second = await f.controller.attach(projection().sink)
      await f.offer()
      const original = f.state.exportActivation().entries[0]!
      const entered = deferred<void>()
      const release = deferred<void>()
      const download = vi.fn(async () => {
        entered.resolve()
        await release.promise
        return f.next.archive
      })
      f.opts.download = download
      const first = f.controller.update(f.handle, 'whatsapp')
      void first.catch(() => undefined)
      let competing: Promise<void> | undefined
      try {
        await Promise.race([entered.promise, first])
        competing = f.controller.update(second, 'whatsapp')
        void competing.catch(() => undefined)
        release.resolve()
        await first
        await expect(competing).rejects.toMatchObject({ code: 'unavailable' })
        expect(download).toHaveBeenCalledOnce()
        expect(f.starts()).toBe(2)
        expect(f.state.exportActivation().entries).toMatchObject([
          { installId: original.installId, release: { version: '0.1.3' } },
        ])
        expect(f.controller.admitted(second, 'whatsapp', original.installId)).toBe(true)
        expect(await readFile(join(f.data, 'login'), 'utf8')).toBe('fictional-paired-phone')
        expect(await readFile(join(f.data, 'settings'), 'utf8')).toBe('{"fictionalGroup":true}')
      } finally {
        release.resolve()
        await Promise.allSettled([first, competing])
        await f.controller.detach(second)
      }
    })
    it('refuses corrupt replacement bytes before stopping the old version', async () => {
      const f = await setup()
      await f.offer()
      f.opts.download = async () => Buffer.from('fictional corrupt archive')
      f.events.length = 0
      await expect(f.controller.update(f.handle, 'whatsapp')).rejects.toThrow()
      expect(f.events).not.toContain('stop')
      expect(f.state.exportActivation().entries[0]?.release.version).toBe('0.1.0')
      expect(f.state.inspect().pending).toBeNull()
    })
    it('person control refreshes the trusted source and updates while revoking a stale screen', async () => {
      const f = await setup(true)
      await f.controller.detach(f.handle)
      let offered = f.old
      f.opts.refreshCatalogue = async () => ({
        catalogue: { bytes: offered.bytes },
        repoCatalogueSha256: pluginSha256(offered.bytes),
        names: f.opts.names,
      })
      const bridge = await servePersonPluginControl({
        root: f.root,
        key: 'a'.repeat(64),
        controller: sharedLifecycleWorkspaces(f.controller),
        read: async () => null,
      })
      const client = await connectPluginSettings({
        path: bridge.path,
        personKey: 'a'.repeat(64),
        root: f.root,
        target: f.opts.target,
        repoCatalogueSha256: pluginSha256(f.old.bytes),
        catalogue: { bytes: f.old.bytes },
        projection: projection().sink,
        propose() {},
      })
      try {
        const screen = await client.screen('whatsapp')
        expect(screen.current(screen.binding)).toBe(true)
        offered = f.next
        await expect(client.refreshCatalogue!('0'.repeat(64))).rejects.toThrow()
        expect((await client.catalogue())[0]?.updateVersion).toBeUndefined()
        await client.refreshCatalogue!(pluginSha256(f.next.bytes))
        expect((await client.catalogue())[0]?.updateVersion).toBe('0.1.3')
        await client.update!('whatsapp')
        expect(screen.current(screen.binding)).toBe(false)
        const nextScreen = await client.screen('whatsapp')
        expect(nextScreen.verified.manifest.version).toBe('0.1.3')
        expect(await readFile(join(f.data, 'login'), 'utf8')).toBe('fictional-paired-phone')
      } finally {
        await client.close()
        await bridge.close()
      }
    })
    it('opens after a restart whose unfinished update cannot start, and starts the others', async () => {
      const f = await setup()
      const chrome = packageFixture({ manifest: { ...f.old.manifest, id: 'chrome' } })
      const listing = (whatsapp: typeof f.old) =>
        catalogueBytes({ format: 1, entries: [chrome.release, whatsapp.release] })
      const download = f.opts.download!
      f.opts.download = async (release, signal) =>
        release.id === 'chrome' ? chrome.archive : download(release, signal)
      f.opts.catalogue = listing(f.old)
      await f.controller.install(f.handle, 'chrome')
      const installed = f.state.exportActivation().entries.find((one) => one.pluginId === 'chrome')
      f.opts.refreshCatalogue = async () => ({ catalogue: listing(f.next), names: f.opts.names })
      await f.controller.refreshCatalogue(pluginSha256(listing(f.next).bytes))
      const started: string[] = []
      const start = f.opts.runtime.start.bind(f.opts.runtime)
      f.opts.runtime.start = async (spec) => {
        const run = await start(spec)
        const name = `${spec.package.manifest.id} ${spec.package.manifest.version}`
        started.push(name)
        if (name !== 'whatsapp 0.1.3') return run
        return { ...run, ready: () => Promise.reject(new Error('fictional readiness timeout')) }
      }
      await expect(f.controller.update(f.handle, 'whatsapp')).rejects.toThrow()
      const unfinished = f.state.inspect().pending?.request.operationId
      expect(unfinished).toBeDefined()
      started.length = 0
      const state = reopenLifecycleFixture(f)
      const recovered = await PluginLifecycleController.open({
        ...f.opts,
        state,
        download: async () => {
          throw new Error('Recovery must not download')
        },
      })
      expect(started).toEqual(['whatsapp 0.1.3'])
      expect(state.inspect().pending?.request.operationId).toBe(unfinished)
      const handle = await recovered.attach(projection().sink)
      expect(started).toEqual(['whatsapp 0.1.3', 'chrome 0.1.0'])
      expect(recovered.admitted(handle, 'chrome', installed!.installId)).toBe(true)
      const cards = (await recovered.status()).cards
      expect(cards.find((one) => one.id === 'chrome')).toMatchObject({ state: 'Running' })
      expect(cards.find((one) => one.id === 'whatsapp')).toMatchObject({
        installed: true,
        state: 'Unavailable',
      })
      expect(await readFile(join(f.data, 'login'), 'utf8')).toBe('fictional-paired-phone')
    })
    it('releases a recovered update whose state completed before its write reported an error', async () => {
      const f = await setup()
      await f.offer()
      f.opts.fault = (at) => {
        if (at === 'ready') throw new Error('fictional interruption')
      }
      await expect(f.controller.update(f.handle, 'whatsapp')).rejects.toThrow()
      const state = reopenLifecycleFixture(f)
      const complete = state.complete.bind(state)
      state.complete = (operationId) => {
        complete(operationId)
        throw new Error('fictional sync failure after the rename')
      }
      const recovered = await PluginLifecycleController.open({ ...f.opts, state, fault: undefined })
      const handle = await recovered.attach(projection().sink)
      expect(state.inspect().pending).toBeNull()
      const { installId } = state.exportActivation().entries[0]!
      expect(recovered.admitted(handle, 'whatsapp', installId)).toBe(true)
    })
    it('a recovered update that cannot start changes no file, and finishes once its release starts', async () => {
      const f = await setup()
      await f.offer()
      let broken = true
      const start = f.opts.runtime.start.bind(f.opts.runtime)
      f.opts.runtime.start = async (spec) => {
        const run = await start(spec)
        if (!broken || spec.package.manifest.version !== '0.1.3') return run
        return { ...run, ready: () => Promise.reject(new Error('fictional readiness timeout')) }
      }
      await expect(f.controller.update(f.handle, 'whatsapp')).rejects.toThrow()
      const removeData = vi.fn()
      f.opts.runtime.removeData = removeData
      const state = reopenLifecycleFixture(f)
      const before = await diskBytes(f.root)
      let clock = 1_000_000
      const recovered = await PluginLifecycleController.open({ ...f.opts, state, now: () => clock })
      expect(await diskBytes(f.root)).toEqual(before)
      broken = false
      await recovered.status()
      clock += 5_001
      await recovered.status()
      await vi.waitFor(() => expect(state.inspect().pending).toBeNull())
      const handle = await recovered.attach(projection().sink)
      const [current] = state.exportActivation().entries
      expect(current).toMatchObject({ release: { version: '0.1.3' } })
      expect(recovered.admitted(handle, 'whatsapp', current!.installId)).toBe(true)
      expect(removeData).not.toHaveBeenCalled()
      expect(f.events).not.toContain('remove-code')
      expect(fetch).not.toHaveBeenCalled()
      expect(await readFile(join(f.data, 'login'), 'utf8')).toBe('fictional-paired-phone')
      expect(await readFile(join(f.data, 'settings'), 'utf8')).toBe('{"fictionalGroup":true}')
    })
    it('an uninstall from another window during an update removes the plugin once', async () => {
      const f = await setup()
      const second = await f.controller.attach(projection().sink)
      await f.offer()
      const held = deferred<void>()
      const download = f.opts.download!
      f.opts.download = async (release, signal) => {
        await held.promise
        return download(release, signal)
      }
      const removed: string[] = []
      f.opts.runtime.removeData = async (id) => {
        removed.push(id)
      }
      const updating = f.controller.update(f.handle, 'whatsapp')
      void updating.catch(() => undefined)
      const removing = f.controller.uninstall(second, 'whatsapp')
      void removing.catch(() => undefined)
      held.resolve()
      await updating
      await expect(removing).resolves.toMatchObject({ data: 'deleted' })
      expect(removed).toEqual(['whatsapp'])
      expect(f.state.inspect().pending).toBeNull()
      expect(f.state.exportActivation().entries).toEqual([])
      expect((await f.controller.status()).cards[0]).toMatchObject({
        installed: false,
        state: 'Available',
      })
      expect(f.controller.cleanForShutdown()).toBe(true)
    })
  },
)
it.each([
  ['0.1.3', '0.1.0', true],
  ['0.1.0', '0.1.3', false],
  ['0.1.3', '0.1.3', false],
  ['0.10.0', '0.2.0', true],
  ['1.0.0', '1.0.0-beta.2', true],
  ['1.0.0-beta.10', '1.0.0-beta.2', true],
  ['fictional', '0.1.0', false],
] as const)('offers only a newer version (%s compared with %s)', (next, old, expected) =>
  expect(newerPluginVersion(next, old)).toBe(expected),
)
