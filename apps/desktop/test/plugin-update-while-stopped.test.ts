import { afterEach, describe, expect, it, vi } from 'vitest'
import { PluginLifecycleController } from '../src/main/plugins/lifecycle/controller'
import { PluginPackageVault } from '../src/main/plugins/lifecycle/vault'
import type { LifecycleOptions } from '../src/main/plugins/lifecycle/types'
import { parsePluginManifest, type PluginManifest } from '../src/main/plugins/package-schema'
import { pluginSha256 } from '../src/main/plugins/package-digests'
import {
  cleanupLifecycleFixtures,
  fixture,
  projection,
  reopenLifecycleFixture,
} from './plugin-lifecycle-fixtures'
import { hookOnlyFields, packageFixture } from './plugin-package-fixtures'
import { logInfo } from '../src/main/logging/log'

vi.mock('../src/main/logging/log', async (original) => ({
  ...(await original<typeof import('../src/main/logging/log')>()),
  logInfo: vi.fn(),
}))

afterEach(async () => {
  vi.restoreAllMocks()
  vi.mocked(logInfo).mockClear()
  await cleanupLifecycleFixtures()
})

/** A fictional plugin the person installed at 1.0.0; the catalogue then offers 1.0.3. */
async function installed(change: (base: PluginManifest) => Partial<PluginManifest> = () => ({})) {
  const f = await fixture({}, 'fictional-recipe')
  const manifest = (version: string, edit: typeof change = () => ({})) => {
    const base = parsePluginManifest(
      Buffer.from(
        JSON.stringify({
          ...f.pkg.manifest,
          ...hookOnlyFields(),
          executor: { kind: 'node', entry: f.pkg.manifest.server!.entry },
          version,
        }),
      ),
    )
    return parsePluginManifest(Buffer.from(JSON.stringify({ ...base, ...edit(base) })))
  }
  const old = packageFixture({ manifest: manifest('1.0.0') })
  const next = packageFixture({ manifest: manifest('1.0.3', change) })
  const downloads: string[] = []
  const download = async (release: { version: string }) => {
    downloads.push(release.version)
    return release.version === '1.0.3' ? next.archive : old.archive
  }
  const first = await PluginLifecycleController.open({
    ...f.opts,
    catalogue: { bytes: old.bytes },
    download,
    refreshCatalogue: async () => ({ catalogue: { bytes: next.bytes }, names: f.opts.names }),
  })
  const handle = await first.attach(projection(f.events).sink)
  const id = old.manifest.id
  const install = await first.prepareMutation(
    handle,
    'install',
    id,
    old.release.archive.sha256,
    pluginSha256(old.bytes),
  )
  await first.installPrepared(handle, id, install)
  const version = () =>
    f.state.readWorkspaceAdmission().installations.find((one) => one.pluginId === id)?.release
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
    vi.waitFor(() => new PluginPackageVault(f.root, f.opts.target).load(next.release))
  /** One stopped start fetches the newer release; the service then idles out again. */
  const fetched = async () => {
    await (await restart()).attach(projection(f.events).sink)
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
    await service.attach(projection(f.events).sink)
    expect(f.version()).toBe('1.0.0')
    expect(f.starts()).toBe(starts + 1)
    await f.staged()
    const later = await f.restart()
    f.events.length = 0
    await later.attach(projection(f.events).sink)
    expect(f.version()).toBe('1.0.3')
    expect(f.downloads.filter((one) => one === '1.0.3')).toHaveLength(1)
    expect(f.events).not.toContain('stop')
    expect(f.events.some((one) => one.startsWith('remove-'))).toBe(false)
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
    await service.attach(projection(f.events).sink)
    expect(f.version()).toBe('1.0.0')
    expect((await service.status()).cards.find((one) => one.id === f.id)).toMatchObject({
      installedVersion: '1.0.0',
      updateVersion: '1.0.3',
    })
    await (await f.restart()).attach(projection(f.events).sink)
    expect(f.version()).toBe('1.0.0')
    expect(f.downloads.filter((one) => one === '1.0.3')).toHaveLength(1)
    expect(logInfo).not.toHaveBeenCalledWith('plugins', 'automatic update', expect.anything())
  })

  it('keeps the installed release when other authors publish the new one', async () => {
    const f = await installed(() => ({ authors: ['fictional-other-author'] }))
    await f.fetched()
    await (await f.restart()).attach(projection(f.events).sink)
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
    await (await f.restart()).attach(projection(f.events).sink)
    expect(f.version()).toBe('1.0.3')
    expect(f.downloads.filter((one) => one === '1.0.3')).toHaveLength(1)
  })

  it('never updates a plugin this service already tried and failed to start', async () => {
    const f = await installed()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const runtime = f.opts.runtime
    const service = await f.restart({
      runtime: {
        ...runtime,
        start: async () => {
          throw new Error('fictional start failure')
        },
      },
    })
    await service.attach(projection(f.events).sink)
    await f.staged()
    await service.attach(projection(f.events).sink)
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
    const handle = await service.attach(projection(f.events).sink)
    expect(f.version()).toBe('1.0.0')
    expect(f.starts()).toBe(starts + 1)
    expect(f.state.inspect().pending).toBeNull()
    const installId = f.state.readWorkspaceAdmission().installations[0]!.installId
    expect(service.admitted(handle, f.id, installId)).toBe(true)
    await vi.waitFor(() => expect(warned).toHaveBeenCalled())
  })

  it("leaves the person's Update and uninstall working as before", async () => {
    const f = await installed(() => ({ authors: ['fictional-other-author'] }))
    const service = await f.restart()
    const handle = await service.attach(projection(f.events).sink)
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
