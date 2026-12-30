import { afterEach, expect, it } from 'vitest'
import {
  connectPersonPluginControl,
  servePersonPluginControl,
} from '../src/main/plugins/lifecycle/person-control'
import { PluginLifecycleController } from '../src/main/plugins/lifecycle/controller'
import { connectPluginSettings } from '../src/main/plugins/lifecycle/settings-client'
import { parseRepoPluginList } from '../src/main/plugins/catalogue/repo-list'
import { pluginPersonCapability } from '../src/main/plugins/catalogue/capability'
import { connectPluginSettings as oldClient } from './fixtures/plugin-update-parent/lifecycle-settings-client'
import { cleanupLifecycleFixtures, fixture, projection } from './plugin-lifecycle-fixtures'
import { packageFixture } from './plugin-package-fixtures'
import { repoListFor } from './plugin-repo-list-fixtures'

const closers: Array<() => Promise<unknown>> = []
function keepClient(client: { close(): Promise<void> }) {
  const close = client.close.bind(client)
  let closing: Promise<void> | undefined
  client.close = () => (closing ??= close())
  closers.push(() => client.close())
}
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close()
  await cleanupLifecycleFixtures()
})

async function setup() {
  const f = await fixture({}, 'whatsapp')
  const chrome = packageFixture({ manifest: { ...f.pkg.manifest, id: 'chrome' } })
  const extra = packageFixture({ manifest: { ...f.pkg.manifest, id: 'fictional-maps' } })
  const original = repoListFor(f.pkg.release, 'Fictional messages')
  const expanded = {
    format: 1,
    entries: [
      ...original.entries,
      ...repoListFor(chrome.release, 'Fictional browser').entries.map((one) => ({
        ...one,
        minAppVersion: '1.0.0',
      })),
      ...repoListFor(extra.release, 'Fictional maps').entries.map((one) => ({
        ...one,
        minAppVersion: '99.0.0',
      })),
    ],
  }
  const parse = (input: unknown, version = '1.0.0') =>
    parseRepoPluginList(Buffer.from(JSON.stringify(input)), f.opts.target, version)
  const one = parse(original),
    two = parse(expanded),
    three = parse(expanded, '99.0.0')
  let source = two
  const start = f.opts.runtime.start.bind(f.opts.runtime)
  f.opts.runtime.start = async (spec) => {
    const run = await start(spec)
    let exited!: () => void
    return {
      ...run,
      exited: new Promise<void>((resolve) => {
        exited = resolve
      }),
      async stop() {
        await run.stop()
        exited()
      },
    }
  }
  const ownerOptions = {
    ...f.opts,
    repoCatalogueSha256: one.sha256,
    catalogue: { bytes: one.bytes },
    names: { whatsapp: 'Fictional messages', chrome: 'Fictional browser' },
    refreshCatalogue: async () => ({
      catalogue: { bytes: source.bytes },
      repoCatalogueSha256: source.sha256,
      names: {
        whatsapp: 'Fictional messages',
        chrome: 'Fictional browser',
        'fictional-maps': 'Fictional maps',
      },
    }),
  }
  const controller = await PluginLifecycleController.open(ownerOptions)
  const handle = await controller.attach(projection().sink)
  await controller.install(handle, 'whatsapp')
  await controller.refreshCatalogue(two.sha256)
  const key = await pluginPersonCapability(f.root)
  const bridge = await servePersonPluginControl({
    root: f.root,
    key,
    controller,
    read: async () => ({}),
  })
  closers.push(() => bridge.close())
  const clientOptions = (catalogue = three) => ({
    path: bridge.path,
    personKey: key,
    root: f.root,
    repoCatalogueSha256: catalogue.sha256,
    target: f.opts.target,
    catalogue: { bytes: catalogue.bytes },
    projection: projection().sink,
    propose: () => {},
  })
  return {
    ...f,
    bridge,
    controller,
    key,
    one,
    clientOptions,
    expand: async () => {
      source = three
      await controller.refreshCatalogue(three.sha256)
    },
  }
}

it.skipIf(process.platform === 'win32')(
  'an earlier app cannot connect, and discovery and Configure still work after a new ID is admitted',
  async () => {
    const f = await setup()
    await f.expand()
    await expect(oldClient(f.clientOptions(f.one))).rejects.toThrow()

    const client = await connectPluginSettings(f.clientOptions())
    keepClient(client)
    expect((await client.catalogue()).map((one) => one.id)).toEqual([
      'chrome',
      'fictional-maps',
      'whatsapp',
    ])
    const screen = await client.screen('whatsapp')
    expect(screen.verified.manifest.id).toBe('whatsapp')
    expect(screen.current(screen.binding)).toBe(true)
  },
)

it.skipIf(process.platform === 'win32')(
  'refuses the old list request while a protocol 2 connection can still list',
  async () => {
    const f = await setup()
    const channel = await connectPersonPluginControl({
      path: f.bridge.path,
      key: f.key,
      handle: async () => true,
    })
    try {
      await expect(
        channel.call({ kind: 'attach', workspaceId: projection().sink.workspaceId }),
      ).resolves.toEqual({ personProtocol: 2 })
      await expect(channel.call({ kind: 'list' })).rejects.toThrow()
      expect(await channel.call({ kind: 'list-v2' })).toHaveLength(2)
    } finally {
      channel.close()
    }
  },
)
