import { afterEach, describe, expect, it, vi } from 'vitest'
import { pluginNodePolicy } from '../src/main/plugins/node-host'
import { parsePluginManifest } from '../src/main/plugins/package-schema'
import { connectPluginSettings } from '../src/main/plugins/lifecycle/settings-client'
import { servePersonPluginControl } from '../src/main/plugins/lifecycle/person-control'
import { fixture, projection, cleanupLifecycleFixtures } from './plugin-lifecycle-fixtures'
import { hookOnlyFields, manifestFor, packageFixture, verified } from './plugin-package-fixtures'

const closers: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close()
  vi.unstubAllGlobals()
  await cleanupLifecycleFixtures()
})
describe.skipIf(process.platform === 'win32')('versioned plugin declarations', () => {
  it('negotiates contribution support without expanding the strict attach reply', async () => {
    const f = await fixture()
    const bridge = await servePersonPluginControl({
      root: f.root,
      key: 'c'.repeat(64),
      controller: f.controller,
      read: async () => ({}),
    })
    closers.push(() => bridge.close())
    const client = await connectPluginSettings({
      path: bridge.path,
      personKey: 'c'.repeat(64),
      root: f.root,
      target: f.opts.target,
      catalogue: { bytes: f.pkg.bytes },
      projection: projection().sink,
      propose() {},
    })
    closers.push(() => client.close())
    expect(client.features?.()).toEqual(expect.arrayContaining(['contributions-v1', 'hooks-v1']))
  })
})

it.each([
  ['turn.context.titles', ['resource-titles']],
  ['speech.transcribe', ['audio', 'vocabulary']],
  ['transcript.cleanup', ['transcript', 'vocabulary']],
])('does not start a %s executor without a server', (kind, inputs) => {
  const manifest = parsePluginManifest(
    Buffer.from(
      JSON.stringify({
        ...manifestFor(),
        ...hookOnlyFields(),
        hooks: [{ id: 'fictional-hook', kind, api: 1, optional: true, inputs }],
      }),
    ),
  )
  expect(() => pluginNodePolicy(verified(packageFixture({ manifest })))).toThrow()
})
