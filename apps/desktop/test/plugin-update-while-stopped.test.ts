import { afterEach, describe, expect, it, vi } from 'vitest'
import { randomBytes } from 'node:crypto'
import { PluginLifecycleController } from '../src/main/plugins/lifecycle/controller'
import {
  connectPersonPluginControl,
  servePersonPluginControl,
} from '../src/main/plugins/lifecycle/person-control'
import { connectPluginSettings } from '../src/main/plugins/lifecycle/settings-client'
import { PluginPackageVault } from '../src/main/plugins/lifecycle/vault'
import type { LifecycleOptions } from '../src/main/plugins/lifecycle/types'
import { parsePluginManifest, type PluginManifest } from '../src/main/plugins/package-schema'
import { pluginSha256 } from '../src/main/plugins/package-digests'
import {
  cleanupLifecycleFixtures,
  deferred,
  fixture,
  projection,
  reopenLifecycleFixture,
} from './plugin-lifecycle-fixtures'
import { catalogueBytes, packageFixture } from './plugin-package-fixtures'
import { logInfo } from '../src/main/logging/log'

vi.mock('../src/main/logging/log', async (original) => ({
  ...(await original<typeof import('../src/main/logging/log')>()),
  logInfo: vi.fn(),
}))

/** Opens a workspace and waits until each plugin has come, also one that updates first. */
async function opened(service: PluginLifecycleController, sink = projection().sink) {
  const handle = await service.attach(sink)
  await vi.waitFor(async () =>
    expect((await service.status()).cards.filter((one) => one.state !== 'Running')).toEqual([]),
  )
  return handle
}

afterEach(async () => {
  vi.restoreAllMocks()
  vi.mocked(logInfo).mockClear()
  await cleanupLifecycleFixtures()
})

/** Fictional plugins the person installed at 1.0.0; the catalogue then offers 1.0.3 of each. */
async function installed(
  change: (base: PluginManifest) => Partial<PluginManifest> = () => ({}),
  others: string[] = [],
) {
  const f = await fixture({}, 'fictional-recipe')
  const manifest = (id: string, version: string, edit: typeof change = () => ({})) => {
    const base = parsePluginManifest(
      Buffer.from(
        JSON.stringify({
          ...f.pkg.manifest,
          id,
          format: 2,
          authors: ['brocrew'],
          executor: { kind: 'node', entry: f.pkg.manifest.server!.entry },
          hooks: [],
          version,
        }),
      ),
    )
    return parsePluginManifest(Buffer.from(JSON.stringify({ ...base, ...edit(base) })))
  }
  const all = ['fictional-recipe', ...others].map((id) => ({
    id,
    old: packageFixture({ manifest: manifest(id, '1.0.0') }),
    next: packageFixture({ manifest: manifest(id, '1.0.3', change) }),
  }))
  const list = (which: 'old' | 'next') =>
    catalogueBytes({ format: 2, entries: all.map((one) => one[which].release) }).bytes
  const { id } = all[0]!
  const old = { ...all[0]!.old, bytes: list('old') }
  const next = { ...all[0]!.next, bytes: list('next') }
  const downloads: string[] = []
  const download = async (release: { id: string; version: string }) => {
    downloads.push(release.version)
    const one = all.find((plugin) => plugin.id === release.id)!
    return release.version === '1.0.3' ? one.next.archive : one.old.archive
  }
  const first = await PluginLifecycleController.open({
    ...f.opts,
    catalogue: { bytes: old.bytes },
    download,
    refreshCatalogue: async () => ({ catalogue: { bytes: next.bytes }, names: f.opts.names }),
  })
  const handle = await first.attach(projection(f.events).sink)
  for (const one of all) {
    const install = await first.prepareMutation(
      handle,
      'install',
      one.id,
      one.old.release.archive.sha256,
      pluginSha256(old.bytes),
    )
    await first.installPrepared(handle, one.id, install)
  }
  const version = (plugin = id) =>
    f.state.readWorkspaceAdmission().installations.find((one) => one.pluginId === plugin)?.release
      .version
  /** The service starts again after every app has left, so nothing of the plugin runs. */
  const restart = async (options: Partial<LifecycleOptions> = {}) => {
    f.state = reopenLifecycleFixture(f)
    return PluginLifecycleController.open({
      ...f.opts,
      state: f.state,
      catalogue: { bytes: next.bytes },
      download,
      ...options,
    })
  }
  /** The newer release reaches the vault in the background after a stopped start. */
  const staged = () =>
    vi.waitFor(() =>
      Promise.all(
        all.map((one) => new PluginPackageVault(f.root, f.opts.target).load(one.next.release)),
      ),
    )
  /** One stopped start fetches the newer release; the service then idles out again. */
  const fetched = async () => {
    await opened(await restart(), projection(f.events).sink)
    await staged()
  }
  // The same object, so a restart's reopened state is the one the test reads.
  return Object.assign(f, { id, old, next, first, downloads, version, restart, staged, fetched })
}

describe.skipIf(process.platform === 'win32')('plugin update while nothing runs it', () => {
  it('fetches a release that asks for nothing new without waiting, and installs it at the next stopped start', async () => {
    const f = await installed()
    const service = await f.restart()
    const starts = f.starts()
    await opened(service, projection(f.events).sink)
    expect(f.version()).toBe('1.0.0')
    expect(f.starts()).toBe(starts + 1)
    await f.staged()
    const removeCode = vi.spyOn(f.opts.runtime, 'removeCode')
    const later = await f.restart()
    f.events.length = 0
    await opened(later, projection(f.events).sink)
    expect(f.version()).toBe('1.0.3')
    expect(f.downloads.filter((one) => one === '1.0.3')).toHaveLength(1)
    expect(f.events).not.toContain('stop')
    expect(f.events.filter((one) => one.startsWith('remove-'))).toEqual(['remove-code'])
    expect(removeCode.mock.calls).toEqual([[f.id, f.old.release.archive.sha256]])
    const card = (await later.status()).cards.find((one) => one.id === f.id)
    expect(card).toMatchObject({ installedVersion: '1.0.3' })
    expect(card?.updateVersion).toBeUndefined()
    expect(f.state.inspect().operations.at(-1)?.operation.request.consent).toMatchObject({
      action: 'update',
      pluginId: f.id,
      release: { version: '1.0.3', archiveSha256: f.next.release.archive.sha256 },
    })
    expect(logInfo).toHaveBeenCalledWith('plugins', 'automatic update', {
      plugin: f.id,
      from: '1.0.0',
      to: '1.0.3',
    })
  })

  it('keeps the installed release and the Update offer when the new release asks for more', async () => {
    const f = await installed((base) => ({
      permissions: {
        ...base.permissions,
        resources: [
          ...base.permissions.resources,
          { id: 'fictional-contacts', label: 'Fictional contacts', read: true, write: false },
        ],
      },
    }))
    await f.fetched()
    const service = await f.restart()
    await opened(service, projection(f.events).sink)
    expect(f.version()).toBe('1.0.0')
    expect((await service.status()).cards.find((one) => one.id === f.id)).toMatchObject({
      installedVersion: '1.0.0',
      updateVersion: '1.0.3',
    })
    await opened(await f.restart(), projection(f.events).sink)
    expect(f.version()).toBe('1.0.0')
    expect(f.downloads.filter((one) => one === '1.0.3')).toHaveLength(1)
    expect(logInfo).not.toHaveBeenCalledWith('plugins', 'automatic update', expect.anything())
  })

  it('keeps the installed release when other authors publish the new one', async () => {
    const f = await installed(() => ({ authors: ['fictional-other-author'] }))
    await f.fetched()
    await opened(await f.restart(), projection(f.events).sink)
    expect(f.version()).toBe('1.0.0')
  })

  it('fetches but never installs while the plugin runs, then installs at the first stopped start', async () => {
    const f = await installed()
    await f.first.refreshCatalogue(pluginSha256(f.next.bytes))
    const starts = f.starts()
    f.events.length = 0
    await f.first.attach(projection(f.events).sink)
    await f.staged()
    await f.first.attach(projection(f.events).sink)
    expect(f.version()).toBe('1.0.0')
    expect(f.starts()).toBe(starts)
    expect(f.events).not.toContain('stop')
    await opened(await f.restart(), projection(f.events).sink)
    expect(f.version()).toBe('1.0.3')
    expect(f.downloads.filter((one) => one === '1.0.3')).toHaveLength(1)
  })

  it('never updates a plugin this service already tried and failed to start', async () => {
    const f = await installed()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const runtime = f.opts.runtime
    const start = vi.fn(async () => {
      throw new Error('fictional start failure')
    })
    const service = await f.restart({
      runtime: { ...runtime, start },
    })
    await service.attach(projection(f.events).sink)
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    await f.staged()
    await service.attach(projection(f.events).sink)
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2))
    expect(f.version()).toBe('1.0.0')
    expect(f.state.inspect().pending).toBeNull()
  })

  it('starts the installed release at once when the new one cannot be downloaded', async () => {
    const f = await installed()
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const service = await f.restart({
      download: async () => {
        throw new Error('fictional network down')
      },
    })
    const starts = f.starts()
    const handle = await opened(service, projection(f.events).sink)
    expect(f.version()).toBe('1.0.0')
    expect(f.starts()).toBe(starts + 1)
    expect(f.state.inspect().pending).toBeNull()
    const installId = f.state.readWorkspaceAdmission().installations[0]!.installId
    expect(service.admitted(handle, f.id, installId)).toBe(true)
    await vi.waitFor(() => expect(warned).toHaveBeenCalled())
  })

  const three = ['fictional-recipe', 'fictional-kiln', 'fictional-loom'] as const

  it('updates every outdated plugin at one opening, also when two workspaces open together', async () => {
    const f = await installed(undefined, three.slice(1))
    await f.fetched()
    const service = await f.restart()
    const starts = f.starts()
    f.events.length = 0
    await Promise.all([
      opened(service, projection(f.events).sink),
      opened(service, projection(f.events).sink),
    ])
    expect(three.map((id) => f.version(id))).toEqual(['1.0.3', '1.0.3', '1.0.3'])
    expect(f.starts()).toBe(starts + 3)
    expect(f.events).not.toContain('stop')
  })

  it('lets nothing wait for a new release that hangs, and updates the others once it has failed', async () => {
    const [asking, fine, last] = three
    const failing = 'fictional-anvil'
    const f = await installed(
      ({ id, permissions }) =>
        id === asking
          ? {
              permissions: {
                ...permissions,
                resources: [
                  ...permissions.resources,
                  {
                    id: 'fictional-contacts',
                    label: 'Fictional contacts',
                    read: true,
                    write: false,
                  },
                ],
              },
            }
          : {},
      [failing, fine, last],
    )
    await f.fetched()
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { runtime } = f.opts
    const hanging = deferred<never>()
    hanging.promise.catch(() => {})
    const service = await f.restart({
      refreshCatalogue: async () => ({ catalogue: { bytes: f.next.bytes }, names: f.opts.names }),
      runtime: {
        ...runtime,
        start: async (input) => {
          const { id, version } = input.package.manifest
          const run = await runtime.start(input)
          return id === failing && version === '1.0.3'
            ? { ...run, ready: () => hanging.promise }
            : run
        },
      },
    })
    await service.attach(projection(f.events).sink)
    const state = async (id: string) =>
      (await service.status()).cards.find((one) => one.id === id)?.state
    await vi.waitFor(async () => {
      expect(await state(asking)).toBe('Running')
      expect(await state(failing)).toBe('Unavailable')
    })
    // The app reads the plugin list again after it opened; that waits for the update to end.
    const refreshed = service.refreshCatalogue(pluginSha256(f.next.bytes))
    hanging.reject(new Error('fictional failed start'))
    await refreshed
    await vi.waitFor(async () => {
      for (const id of [failing, asking, fine, last]) expect(await state(id)).toBe('Running')
    })
    expect([failing, asking, fine, last].map((id) => f.version(id))).toEqual([
      '1.0.0',
      '1.0.0',
      '1.0.3',
      '1.0.3',
    ])
    expect(f.state.inspect().pending).toBeNull()
    expect(warned).toHaveBeenCalledTimes(1)
  })

  it('is listed as updating while its update runs, and as unfinished once that got stuck', async () => {
    const f = await installed()
    await f.fetched()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { runtime } = f.opts
    const hanging = deferred<never>()
    hanging.promise.catch(() => {})
    let now = 0
    const service = await f.restart({
      now: () => now,
      runtime: {
        ...runtime,
        start: async (input) => ({
          ...(await runtime.start(input)),
          ready: () => hanging.promise,
        }),
      },
    })
    const key = randomBytes(32).toString('hex')
    const host = await servePersonPluginControl({
      root: f.root,
      key,
      controller: service,
      read: async () => null,
    })
    const settings = await connectPluginSettings({
      path: host.path,
      personKey: key,
      root: f.root,
      target: f.opts.target,
      catalogue: { bytes: f.next.bytes },
      projection: projection(f.events).sink,
      propose: () => {},
    })
    // An app from before this reason existed asks without naming it.
    const older = await connectPersonPluginControl({
      path: host.path,
      key,
      handle: async () => true,
    })
    try {
      await older.call({ kind: 'attach', workspaceId: projection().sink.workspaceId })
      const card = async () => (await settings.displayCatalogue!()).cards[0]
      await vi.waitFor(async () =>
        expect(await card()).toMatchObject({ installed: true, unavailableReason: 'updating' }),
      )
      expect(await older.call({ kind: 'list-display' })).toMatchObject({
        cards: [{ installed: true, unavailableReason: 'operation-pending' }],
      })
      // Also when it takes longer than an unfinished one waits for its next try.
      for (let look = 0; look < 3; look++) {
        now += 6_000
        expect(await card()).toMatchObject({ unavailableReason: 'updating' })
      }
      // The new release fails, and so does going back: the update stays unfinished.
      f.state.abort = () => {
        throw new Error('fictional write failure')
      }
      hanging.reject(new Error('fictional failed start'))
      await vi.waitFor(async () =>
        expect(await card()).toMatchObject({
          installed: true,
          unavailableReason: 'operation-pending',
        }),
      )
      expect(f.state.inspect().pending).not.toBeNull()
    } finally {
      await settings.close()
      older.close()
      await host.close()
    }
  })

  it.each([
    ['before its new release starts', 0],
    ['after its new release started', 1],
  ])('leaves no update half done when every app goes %s', async (_, done) => {
    const f = await installed(undefined, three.slice(1))
    await f.fetched()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { runtime } = f.opts
    let present = true,
      left = false
    const leave = () => {
      if (!left) present = false
      left = true
    }
    const service = await f.restart({
      hasAppLease: () => present,
      fault: (at) => {
        if (at === 'prepared' && done === 0) leave()
      },
      runtime: {
        ...runtime,
        start: async (input) => {
          // As the plugin service does: nothing starts without an app.
          if (!present) throw new Error('fictional missing app')
          const run = await runtime.start(input)
          if (input.package.manifest.version === '1.0.3') leave()
          return run
        },
      },
    })
    const gone = await service.attach(projection(f.events).sink)
    await vi.waitFor(() => expect(left).toBe(true))
    await service.detach(gone)
    await vi.waitFor(() => expect(f.state.readWorkspaceAdmission().pending).toBeNull())
    expect(three.filter((id) => f.version(id) === '1.0.3')).toHaveLength(done)
    present = true
    await opened(service, projection(f.events).sink)
    await opened(await f.restart(), projection(f.events).sink)
    expect(three.map((id) => f.version(id))).toEqual(['1.0.3', '1.0.3', '1.0.3'])
  })

  it("leaves the person's Update and uninstall working as before", async () => {
    const f = await installed(() => ({ authors: ['fictional-other-author'] }))
    const service = await f.restart()
    const handle = await opened(service, projection(f.events).sink)
    expect(f.version()).toBe('1.0.0')
    await f.staged()
    const update = await service.prepareMutation(
      handle,
      'update',
      f.id,
      f.next.release.archive.sha256,
      pluginSha256(f.next.bytes),
    )
    await service.updatePrepared(handle, f.id, update)
    expect(f.version()).toBe('1.0.3')
    await service.uninstall(handle, f.id)
    expect(f.version()).toBeUndefined()
  })
})
