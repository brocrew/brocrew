import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPluginNodeHost } from '../src/main/plugins/node-host'
import type { PluginNodeRuntime } from '../src/main/plugins/node-runtime'
import {
  FOLDERS_ROUTE,
  LEFT_BY_AN_EARLIER_BUILD,
  leaveAsAnEarlierBuildDid,
  theAppsOwnFolders,
  whatIsLeft,
} from './fixtures/plugin-folders'
import { hostedPackage, pluginNodeHostServerSource } from './fixtures/plugin-node-host-server'
import { pluginNodeRuntimeFixture } from './lib/plugin-node-runtime-fixture'

const NOT_FOUND = ' res.writeHead(404).end();\n});'
const source = pluginNodeHostServerSource.replace(NOT_FOUND, FOLDERS_ROUTE + NOT_FOUND)

// The Windows host has its own test of this, in plugin-windows-host.test.ts.
describe.skipIf(process.platform === 'win32')('a plugin starts in the app’s own folders', () => {
  let root = ''
  let runtime: PluginNodeRuntime
  beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'of-')))
    runtime = (await pluginNodeRuntimeFixture(root)).runtime
  }, 30000)
  afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true })
  })

  it('finds the profile, link and sign-in an earlier build left, with the app’s own home and temporary folder', async () => {
    expect(source).toContain(FOLDERS_ROUTE)
    const plugins = join(root, 'plugins')
    const data = join(plugins, 'data/chrome')
    leaveAsAnEarlierBuildDid(data)
    const host = createPluginNodeHost({ root: plugins, runtime, readyMs: 5000 })
    try {
      const handle = await host.start(hostedPackage(source))
      const ready = await handle.ready()
      expect(
        await (
          await fetch(ready.origin + '/v1/folders', { headers: ready.admin().headers })
        ).json(),
      ).toEqual(theAppsOwnFolders(data))
      expect(await handle.stop()).toEqual({ exited: true })
    } finally {
      await host.stop()
    }
    expect(whatIsLeft(data)).toEqual(LEFT_BY_AN_EARLIER_BUILD)
  }, 15000)
})
