import { afterEach, describe, expect, it } from 'vitest'
import { connectPluginSettings } from '../src/main/plugins/lifecycle/settings-client'
import { servePersonPluginControl } from '../src/main/plugins/lifecycle/person-control'
import { fixture, projection, cleanupLifecycleFixtures } from './plugin-lifecycle-fixtures'

const closers: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close()
  await cleanupLifecycleFixtures()
})

describe.skipIf(process.platform === 'win32')('contribution support', () => {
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
