import { randomBytes, randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { fixture, projection, cleanupLifecycleFixtures } from './plugin-lifecycle-fixtures'
import { catalogueBytes, preparedPackageFixture } from './plugin-package-fixtures'
import { PluginLifecycleController } from '../src/main/plugins/lifecycle/controller'
import { PluginPackageVault } from '../src/main/plugins/lifecycle/vault'
import { sharedLifecycleWorkspaces } from '../src/main/plugins/lifecycle/workspaces'
import { servePersonPluginControl } from '../src/main/plugins/lifecycle/person-control'
import { connectPluginSettings } from '../src/main/plugins/lifecycle/settings-client'
import { PersonChannel } from '../src/main/plugins/lifecycle/transport'
import { pluginSha256 } from '../src/main/plugins/package-digests'
import { disclosureTree } from './plugin-disclosure-fixtures'
const closers: Array<() => Promise<unknown>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const close of closers.splice(0).reverse()) await close()
  await cleanupLifecycleFixtures()
})

async function setup(installed: boolean) {
  const f = await fixture()
  const first = preparedPackageFixture(f.pkg.manifest, '1.0.1'),
    next = preparedPackageFixture(f.pkg.manifest, '1.0.2')
  let offer = first
  const options = {
    ...f.opts,
    catalogue: { bytes: first.bytes },
    download: vi.fn(async () => offer.archive),
    refreshCatalogue: async () => ({
      catalogue: { bytes: offer.bytes },
      names: f.opts.names,
    }),
  }
  if (installed) {
    const seed = await PluginLifecycleController.open(options)
    const handle = await seed.attach(projection().sink)
    const prepared = await seed.prepareMutation(
      handle,
      'install',
      'chrome',
      first.release.archive.sha256,
      pluginSha256(first.bytes),
    )
    await seed.installPrepared(handle, 'chrome', prepared)
    const seeded = f.state.inspect()
    expect(seeded.pending).toBeNull()
    expect(seeded.guards).toHaveLength(1)
    expect(seeded.guards[0]?.release.archiveSha256).toBe(first.release.archive.sha256)
    expect(seeded.guards[0]?.release.version).toBe(first.release.version)
  }
  const controller = await PluginLifecycleController.open(options),
    key = randomBytes(32).toString('hex')
  // The plugin runs for another workspace, so the newer release waits for the person's Update.
  if (installed) await controller.attach(projection().sink)
  offer = next
  await controller.refreshCatalogue(pluginSha256(next.bytes))
  const bridge = await servePersonPluginControl({
    root: f.root,
    key,
    controller: sharedLifecycleWorkspaces(controller),
    read: async () => null,
  })
  closers.push(() => bridge.close())
  async function connect(catalogue = options.catalogue) {
    const c = await connectPluginSettings({
      root: f.root,
      path: bridge.path,
      personKey: key,
      catalogue,
      target: f.opts.target,
      projection: projection().sink,
      download: async (release) =>
        release.archive.sha256 === first.release.archive.sha256 ? first.archive : next.archive,
      propose() {},
    })
    closers.push(() => c.close())
    // Attaching fetches the newer release in the background; let it land before any snapshot.
    if (installed)
      await vi.waitFor(() => new PluginPackageVault(f.root, f.opts.target).load(next.release))
    return c
  }
  const snapshot = async () => ({
    state: structuredClone(f.state.inspect()),
    tree: await disclosureTree(f.root),
    events: [...f.events],
    starts: f.starts(),
    downloads: options.download.mock.calls.length,
  })
  return { f, first, next, controller, connect, snapshot, digest: pluginSha256(next.bytes) }
}

it('installs the same reviewed release when another window has a different list', async () => {
  const f = await setup(false)
  const current = await f.connect()
  const extra = preparedPackageFixture({ ...f.f.pkg.manifest, id: 'fictional-maps' })
  const otherList = catalogueBytes({ format: 2, entries: [f.next.release, extra.release] })
  const other = await f.connect(otherList)
  const review = await other.reviewMutation!('install', 'chrome')
  expect(review.details.digest).toBe(f.next.release.archive.sha256)

  await other.install('chrome', review.consent)
  expect((await current.catalogue())[0]).toMatchObject({ installedVersion: '1.0.2' })
})

it('refuses review if a window offers a different release for the selected plugin', async () => {
  const f = await setup(false)
  const old = await f.connect(f.first)
  const before = await f.snapshot()

  await expect(old.reviewMutation!('install', 'chrome')).rejects.toMatchObject({
    code: 'policy-refused',
  })
  expect(await f.snapshot()).toEqual(before)
})
it.each(['install', 'update'] as const)(
  'real client and real prepared owner complete %s with the exact disclosure proof',
  async (action) => {
    const f = await setup(action === 'update'),
      c = await f.connect()
    const consent = await c.prepareMutation!(action, 'chrome')
    await c[action]!('chrome', consent)
    expect((await c.catalogue())[0]).toMatchObject({ installed: true, installedVersion: '1.0.2' })
  },
)
it.each(['install', 'update'] as const)(
  'real owner refuses forged and cross-session %s proofs without effects',
  async (action) => {
    const f = await setup(action === 'update'),
      a = await f.connect(),
      b = await f.connect()
    const original = PersonChannel.prototype.call,
      proofA = await a.prepareMutation!(action, 'chrome')
    for (const forged of [randomUUID(), proofA.preparation]) {
      const proofB = await b.prepareMutation!(action, 'chrome'),
        before = await f.snapshot()
      const spy = vi.spyOn(PersonChannel.prototype, 'call').mockImplementation(function (
        this: PersonChannel,
        input: unknown,
      ) {
        const value = input as Record<string, unknown>
        return original.call(
          this,
          value.kind === action + '-prepared' ? { ...value, preparation: forged } : input,
        )
      })
      await expect(b[action]!('chrome', proofB)).rejects.toMatchObject({ code: 'policy-refused' })
      expect(await f.snapshot()).toEqual(before)
      spy.mockRestore()
      await expect(b[action]!('chrome', proofB)).rejects.toMatchObject({ code: 'policy-refused' })
      expect(await f.snapshot()).toEqual(before)
    }
    await a[action]!('chrome', proofA)
    expect((await a.catalogue())[0]).toMatchObject({ installedVersion: '1.0.2' })
  },
)
it.each(['install', 'update'] as const)(
  'same-byte owner refresh refuses stale %s once, then fresh review succeeds',
  async (action) => {
    const f = await setup(action === 'update'),
      c = await f.connect(),
      proof = await c.prepareMutation!(action, 'chrome')
    await f.controller.refreshCatalogue(f.digest)
    const before = await f.snapshot(),
      wire = vi.spyOn(PersonChannel.prototype, 'call')
    await expect(c[action]!('chrome', proof)).rejects.toMatchObject({ code: 'policy-refused' })
    expect(await f.snapshot()).toEqual(before)
    await expect(c[action]!('chrome', proof)).rejects.toMatchObject({ code: 'policy-refused' })
    expect(
      wire.mock.calls.filter(
        ([input]) => (input as { kind?: string }).kind === action + '-prepared',
      ),
    ).toHaveLength(1)
    expect(await f.snapshot()).toEqual(before)
    const fresh = await c.prepareMutation!(action, 'chrome')
    await c[action]!('chrome', fresh)
    expect((await c.catalogue())[0]).toMatchObject({ installedVersion: '1.0.2' })
  },
)
