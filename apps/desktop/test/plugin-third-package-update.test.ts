import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { PLUGIN_LIST_URL } from '../src/main/plugins/catalogue/download'
import { loadRepoPluginList } from '../src/main/plugins/catalogue/repo-list'
import { bootstrapPluginLifecycle } from '../src/main/plugins/lifecycle/bootstrap'
import { PluginLifecycleController } from '../src/main/plugins/lifecycle/controller'
import type { createSupervisorLifecycle } from '../src/main/plugins/lifecycle/supervisor'
import { createPluginNodeHost, type PluginNodeProcess } from '../src/main/plugins/node-host'
import { createPluginToolBroker } from '../src/main/plugins/tool-broker'
import { pluginBrokerBinding } from '../src/main/plugins/lifecycle/broker-binding'
import { readPluginConfiguration } from '../src/main/plugins/lifecycle/configuration'
import { lanternServerSource } from './fixtures/third-party-settings-source'
import { cleanupLifecycleFixtures, fixture, projection } from './plugin-lifecycle-fixtures'
import { manifestFor, packageFixture } from './plugin-package-fixtures'
import { repoListFor } from './plugin-repo-list-fixtures'
import { prepareRuntime, startOnNodeHost } from './plugin-third-package-runtime'

const seams = vi.hoisted(() => ({ lifecycle: vi.fn() }))
vi.mock('../src/main/plugins/lifecycle/supervisor', () => ({
  createSupervisorLifecycle: seams.lifecycle,
}))

const teardowns: (() => Promise<unknown>)[] = []
afterEach(async () => {
  try {
    for (const close of teardowns.splice(0).reverse()) await close()
    await cleanupLifecycleFixtures()
  } finally {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  }
})

const ID = 'fictional-lantern'
function lantern(version: string, tool: string, defaults: Record<string, string | number>) {
  const files = new Map([
    ['server.mjs', Buffer.from(lanternServerSource({ version, tool, defaults }))],
    ['ui/index.html', Buffer.from('<!doctype html><title>Fictional lantern</title>')],
  ])
  const manifest = manifestFor(files)
  Object.assign(manifest, {
    id: ID,
    version,
    platforms: [{ os: process.platform, cpu: process.arch }],
    server: { entry: 'server.mjs', mcpPath: '/mcp', adminPath: '/admin' },
    serviceTemplates: [],
    permissions: { description: 'Light a fictional lantern.', resources: [] },
  })
  return packageFixture({ files, manifest })
}

it.skipIf(process.platform === 'win32')(
  'a plugin the app has never heard of installs from the list, shows its tools and settings, and updates',
  async () => {
    const first = lantern('1.0.0', 'light_lantern', { brightness: 3 })
    const second = lantern('1.1.0', 'dim_lantern', { brightness: 3, colour: 'amber' })
    let offered = first
    const asset = () => repoListFor(offered.release).entries[0]!.targets[0]!.url
    const network = globalThis.fetch
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input)
      if (url === PLUGIN_LIST_URL)
        return new Response(JSON.stringify(repoListFor(offered.release, 'Fictional lantern')))
      if (url === asset()) return new Response(new Uint8Array(offered.archive))
      // The plugin's own server on this machine; nothing else leaves it.
      if (url.startsWith('http://127.0.0.1:')) return network(input, init)
      throw new Error(`unexpected request: ${url}`)
    })

    const f = await fixture()
    const target = f.opts.target
    const children: PluginNodeProcess[] = []
    const host = createPluginNodeHost({
      root: join(f.root, 'node-host'),
      runtime: await prepareRuntime(),
      readyMs: 5000,
    })
    teardowns.push(async () => expect(await host.stop()).toEqual({ exited: true }))
    seams.lifecycle.mockImplementation(
      async (options: Parameters<typeof createSupervisorLifecycle>[0]) => {
        const controller = await PluginLifecycleController.open({
          ...options.lifecycle,
          runtime: { ...f.opts.runtime, start: startOnNodeHost(host, children) },
        })
        return { controller, path: 'fictional-control', close: () => controller.drain() }
      },
    )
    const loaded = await loadRepoPluginList({ root: f.root, target, appVersion: '1.0.0' })
    let stopOwner!: () => void
    const closed = new Promise<void>((resolve) => {
      stopOwner = resolve
    })
    const service = await bootstrapPluginLifecycle({
      root: f.root,
      workspaceRoots: [f.workspace],
      owner: { closed } as Parameters<typeof bootstrapPluginLifecycle>[0]['owner'],
      host: {} as Parameters<typeof bootstrapPluginLifecycle>[0]['host'],
      plan: {
        source: 'repo-list',
        appVersion: '1.0.0',
        catalogue: loaded.catalogue,
        catalogueSha256: loaded.sha256,
        names: Object.fromEntries(loaded.entries.map((one) => [one.id, one.name])),
        personKey: 'a'.repeat(64),
      },
    })
    teardowns.push(async () => {
      try {
        await service.close()
      } finally {
        stopOwner()
        await closed
      }
    })
    const { controller } = service
    const workspace = projection().sink
    const handle = await controller.attach(workspace)

    // What an agent is offered and what the plugin's settings page reads, from the running release.
    const running = async () => {
      const view = controller.agentAttachments(workspace.workspaceId)[0]!
      const broker = createPluginToolBroker({
        ...(await pluginBrokerBinding(view)),
        binding: { pluginId: ID, installId: view.installation.installId, epoch: view.runId },
        reservedNamespace: 'brobot',
        hostToolNames: [],
        occupiedNamespaces: [],
        occupiedQualifiedNames: [],
      })
      teardowns.push(async () => broker.owner.invalidate())
      const agent = broker.owner.grantAgent(
        broker.owner.attach(workspace.workspaceId),
        'fictional-agent',
      )
      const tools = broker.agent.discover(agent)
      const connection = await controller.screen(handle, ID).connection
      const signal = AbortSignal.timeout(10_000)
      return {
        tools: tools.map((tool) => tool.name),
        answer: await broker.agent.call(agent, tools[0]!.qualifiedName, {}),
        settings: () => readPluginConfiguration(connection, signal, workspace.workspaceId),
        // The app's own route for a settings change.
        change: async (proposal: unknown) => {
          const { installation } = controller.screen(handle, ID)
          await controller.applyProfile(handle, {
            pluginId: ID,
            installId: installation.installId,
            incarnation: installation.incarnation,
            revision: await controller.profileRevision(handle, ID, installation.installId),
            proposal,
          })
        },
      }
    }

    await controller.install(handle, ID)
    const before = await running()
    expect(before.tools).toEqual(['light_lantern'])
    expect(before.answer).toMatchObject({ content: [{ text: 'light_lantern 1.0.0' }] })
    expect(await before.settings()).toEqual({ brightness: 3 })
    await before.change({ brightness: 7 })
    expect(await before.settings()).toEqual({ brightness: 7 })

    offered = second
    const refreshed = await loadRepoPluginList({ root: f.root, target, appVersion: '1.0.0' })
    await controller.refreshCatalogue(refreshed.sha256)
    expect((await controller.status()).cards[0]).toMatchObject({
      name: 'Fictional lantern',
      installedVersion: '1.0.0',
      updateVersion: '1.1.0',
    })
    await controller.update(handle, ID)

    expect((await controller.status()).cards[0]).toMatchObject({
      state: 'Running',
      installedVersion: '1.1.0',
    })
    const after = await running()
    expect(after.tools).toEqual(['dim_lantern'])
    expect(after.answer).toMatchObject({ content: [{ text: 'dim_lantern 1.1.0' }] })
    // The changed setting stays, beside the one the new release adds.
    expect(await after.settings()).toEqual({ brightness: 7, colour: 'amber' })
    expect(children).toHaveLength(2)
  },
  30_000,
)
