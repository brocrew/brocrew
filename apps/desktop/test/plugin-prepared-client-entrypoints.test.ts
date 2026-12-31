import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { registerPluginSettings, type PluginSettingsController } from '../src/main/plugins/settings'
import { fixture, cleanupLifecycleFixtures } from './plugin-lifecycle-fixtures'
import { packageFixture } from './plugin-package-fixtures'
import { repoListFor } from './plugin-repo-list-fixtures'
import { parseRepoPluginList } from '../src/main/plugins/catalogue/repo-list'
import { PLUGIN_LIST_URL } from '../src/main/plugins/catalogue/download'
import { PersonChannel } from '../src/main/plugins/lifecycle/transport'
import { preparedPeer } from './plugin-prepared-peer-fixtures'
import { join } from 'node:path'

vi.mock('../src/main/plugins/ui/host', () => ({ openPluginConfigurationView: vi.fn() }))
const seams = vi.hoisted(() => ({ connect: vi.fn(), launch: vi.fn(() => async () => {}) }))
vi.mock('../src/main/plugins/lifecycle/settings-client', () => ({
  connectPluginSettings: seams.connect,
}))
vi.mock('../src/main/plugins/supervisor/launcher', () => ({
  createPluginSupervisorLauncher: seams.launch,
}))
import { productionPluginController } from '../src/main/plugins/production'
import type { PluginSupervisorAttachment } from '../src/main/plugins/supervisor/client'
const closers: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close()
  await cleanupLifecycleFixtures()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})
function ipcFor(controller: PluginSettingsController) {
  const owner = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    webContents: Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn() }),
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
  })
  const ipc = { handle: vi.fn() }
  registerPluginSettings(ipc, () => owner as never, controller)
  return (input: unknown) =>
    ipc.handle.mock.calls[0]![1](
      { sender: owner.webContents, senderFrame: owner.webContents.mainFrame },
      input,
    )
}
it.each(['install', 'update'] as const)(
  'the IPC %s path refuses a versioned card before asking its controller to mutate',
  async (action) => {
    const card = {
      id: 'chrome',
      name: 'Fictional browser',
      installed: action === 'update',
      state: action === 'update' ? ('Running' as const) : ('Available' as const),
      preparationRequired: true as const,
      ...(action === 'update' ? { installedVersion: '1.0.1', updateVersion: '1.0.2' } : {}),
    }
    const controller = {
      catalogue: vi.fn(async () => [card]),
      install: vi.fn(async () => {}),
      update: vi.fn(async () => {}),
      uninstall: vi.fn(async () => {}),
      screen: vi.fn(),
      retry: vi.fn(async () => [card]),
    }
    const call = ipcFor(controller)
    expect(await call({ kind: 'list' })).toMatchObject({ ok: true, cards: [card] })
    expect(await call({ kind: action, id: 'chrome' })).toMatchObject({ ok: false })
    expect(controller.install).not.toHaveBeenCalled()
    expect(controller.update).not.toHaveBeenCalled()
    expect(await call({ kind: 'retry', id: 'chrome' })).toMatchObject({ ok: true })
    expect(controller.install).not.toHaveBeenCalled()
    expect(controller.update).not.toHaveBeenCalled()
    expect(controller.retry).toHaveBeenCalledOnce()
    expect(await call({ kind: 'uninstall', id: 'chrome' })).toMatchObject({ ok: true })
    expect(controller.uninstall).toHaveBeenCalledOnce()
  },
)
async function production(installed: boolean, { ownerListsOffer = true } = {}) {
  const f = await fixture(),
    manifest = {
      ...f.pkg.manifest,
      format: 2 as const,
      authors: ['fern-makers'],
      version: '1.0.2',
      executor: { kind: 'node' as const, entry: f.pkg.manifest.server!.entry },
      hooks: [],
    }
  const pkg = packageFixture({ manifest }),
    raw = repoListFor(pkg.release)
  const v2 = {
    ...raw,
    format: 2,
    entries: raw.entries.map((entry) => ({ ...entry, authors: ['fern-makers'] })),
  }
  const admitted = parseRepoPluginList(Buffer.from(JSON.stringify(v2)), f.opts.target, '1.0.0')
  const peer = await preparedPeer(f.root, admitted.sha256, installed)
  closers.push(() => peer.close())
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      expect(String(url)).toBe(PLUGIN_LIST_URL)
      return new Response(JSON.stringify(v2))
    }),
  )
  const actual = await vi.importActual<
    typeof import('../src/main/plugins/lifecycle/settings-client')
  >('../src/main/plugins/lifecycle/settings-client')
  const connections: Awaited<ReturnType<typeof actual.connectPluginSettings>>[] = []
  seams.connect.mockImplementation(
    async (options: Parameters<typeof actual.connectPluginSettings>[0]) => {
      const c = await actual.connectPluginSettings({
        ...options,
        path: peer.path,
        personKey: peer.key,
      })
      if (!ownerListsOffer)
        c.displayCatalogue = async () => ({ cards: [], evidence: { installed: [], pending: null } })
      vi.spyOn(c, 'install')
      if (c.update) vi.spyOn(c, 'update')
      connections.push(c)
      return c
    },
  )
  const controller = productionPluginController()
  closers.push(() => controller.close())
  const supervisor = {
    start: vi.fn(),
    ready: vi.fn(async () => true),
    lifecycleReady: vi.fn(async () => {}),
    holdsLease: () => false,
    stoppedCleanly: () => false,
  }
  controller.start({
    root: f.root,
    workspaceRoot: f.workspace,
    resourcesRoot: join(f.parent, 'resources'),
    build: 'fictional-build',
    appVersion: '1.0.0',
    target: f.opts.target,
    supervisor: supervisor as unknown as PluginSupervisorAttachment,
  })
  expect(await controller.ready!()).toBe(true)
  return { f, peer, controller, connections, digest: admitted.sha256 }
}
it('returns a blocked offer while the running service does not list it', async () => {
  const f = await production(false, { ownerListsOffer: false })
  expect(await ipcFor(f.controller)({ kind: 'list' })).toMatchObject({
    ok: true,
    cards: [
      {
        id: 'chrome',
        installed: false,
        state: 'Unavailable',
        mutationBlocked: 'owner-incompatible',
      },
    ],
  })
})
it.each(['install', 'update'] as const)(
  'production %s and retry never send a raw or prepared mutation without disclosure',
  async (action) => {
    const f = await production(action === 'update'),
      call = ipcFor(f.controller),
      channel = vi.spyOn(PersonChannel.prototype, 'call')
    expect(await call({ kind: 'list' })).toMatchObject({ ok: true })
    await expect(
      (f.controller[action] as (id: string) => Promise<void>)('chrome'),
    ).rejects.toThrow()
    expect(await call({ kind: action, id: 'chrome' })).toMatchObject({ ok: false })
    expect(await call({ kind: 'retry', id: 'chrome' })).toMatchObject({ ok: true })
    for (const c of f.connections) {
      expect(c.install).not.toHaveBeenCalled()
      if (c.update) expect(c.update).not.toHaveBeenCalled()
    }
    expect(
      channel.mock.calls.filter(([value]) =>
        ['install', 'update', 'install-prepared', 'update-prepared'].includes(
          String((value as { kind?: string }).kind),
        ),
      ),
    ).toHaveLength(0)
    expect(
      f.peer.calls.filter((value) =>
        ['install', 'update', 'install-prepared', 'update-prepared'].includes(String(value.kind)),
      ),
    ).toHaveLength(0)
  },
)
/** Holds a person's list refresh while the owner switches catalogues. */
async function holdARefresh(f: Awaited<ReturnType<typeof production>>) {
  await f.controller.catalogue(true) // Consume startup reuse before testing a later refresh.
  const call = ipcFor(f.controller),
    gate = f.peer.pauseFeatures(),
    listing = call({ kind: 'list' })
  await gate.entered.promise
  return { call, gate, listing }
}
const settle = () => new Promise((resolve) => setImmediate(resolve))
it('the first Settings list reuses startup verification while the client finishes a catalogue switch', async () => {
  const f = await production(true)
  const fetches = vi.mocked(fetch).mock.calls.length
  const gate = f.peer.pauseFeatures()
  const connection = f.connections[0]!
  const switching = connection.refreshCatalogue!(f.digest)
  let listing: Promise<unknown> | undefined
  let settled = false
  try {
    await gate.entered.promise
    listing = ipcFor(f.controller)({ kind: 'list' }).finally(() => {
      settled = true
    })
    await settle()
    await settle()
    expect(settled).toBe(false)
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(fetches)
  } finally {
    gate.release.resolve()
  }
  await switching
  const answer = await listing
  expect(answer).toMatchObject({ ok: true, cards: [{ id: 'chrome', state: 'Running' }] })
  expect(JSON.stringify(answer)).not.toContain('catalogue-response')
  expect(vi.mocked(fetch)).toHaveBeenCalledTimes(fetches)
  expect(f.peer.calls.filter((call) => call.kind === 'refresh')).toHaveLength(1)
  expect(f.controller.refreshFailed!()).toBe(false)
})
it('status checks during a catalogue refresh wait for it instead of marking every plugin unavailable', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  try {
    const f = await production(true)
    const { call, gate, listing } = await holdARefresh(f)
    let status: Promise<unknown> | undefined
    try {
      status = call({ kind: 'status' })
      vi.advanceTimersByTime(5000) // The service's own status check.
      await settle()
      await settle()
      expect(f.controller.instructionCatalogue()?.map((one) => one.state)).toEqual(['Running'])
    } finally {
      gate.release.resolve()
    }
    expect(await listing).toMatchObject({ ok: true, cards: [{ id: 'chrome', state: 'Running' }] })
    const answer = await status
    expect(answer).toMatchObject({ ok: true, cards: [{ id: 'chrome', state: 'Running' }] })
    expect(JSON.stringify(answer)).not.toContain('catalogue-response')
    expect(f.controller.instructionCatalogue()?.map((one) => one.state)).toEqual(['Running'])
  } finally {
    vi.useRealTimers()
  }
})
it('a list the owner refuses after a catalogue refresh still reports the plugin list failure', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  try {
    const f = await production(true)
    const { call, gate, listing } = await holdARefresh(f)
    const real = PersonChannel.prototype.call
    vi.spyOn(PersonChannel.prototype, 'call').mockImplementation(function (
      this: PersonChannel,
      value: unknown,
      within?: number,
    ) {
      return String((value as { kind?: unknown }).kind).startsWith('list')
        ? Promise.reject(new Error('fictional list refusal'))
        : real.call(this, value, within)
    })
    let status: Promise<unknown> | undefined
    try {
      status = call({ kind: 'status' })
      vi.advanceTimersByTime(5000)
    } finally {
      gate.release.resolve()
    }
    expect(await status).toMatchObject({
      ok: true,
      cards: [{ id: 'chrome', state: 'Unavailable', unavailableReason: 'catalogue-response' }],
    })
    await listing
    expect(f.controller.instructionCatalogue()?.map((one) => one.state)).toEqual(['Unavailable'])
  } finally {
    vi.useRealTimers()
  }
})
