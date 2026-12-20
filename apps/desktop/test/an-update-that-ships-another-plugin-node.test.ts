import { createHash } from 'node:crypto'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { preparePluginNodeRuntime, runtimeFiles } from '../src/main/plugins/node-runtime'
import { pluginNodeRuntimeFixture } from './lib/plugin-node-runtime-fixture'

/**
 * A kept runtime is named by an id that hashes `runtime.json` (the Node version and the executable's
 * own digest, written at packaging) and the host scripts. An update that ships another executable
 * is therefore another runtime: it is copied and checked in full, and the old kept copy is not used.
 */
// The runtime fixture does not prepare on Windows (the hosted run failed in this file's setup
// there), and the host suite that shares it is skipped there too.
describe.skipIf(process.platform === 'win32')('a plugin runtime an update replaces', () => {
  let root: string, resources: string
  beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'nh-update-')))
    resources = (await pluginNodeRuntimeFixture(root)).resources
  })
  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('is copied afresh when an update ships a different bundled executable', async () => {
    const durableRoot = join(root, 'updated-runtime')
    const first = await preparePluginNodeRuntime({ resourcesRoot: resources, durableRoot })
    const keptBefore = (await runtimeFiles(first)).node
    const source = join(resources, 'plugin-node', basename(keptBefore))
    const metadata = join(resources, 'plugin-node', 'runtime.json')
    const bundled = await readFile(source)
    const described = await readFile(metadata)
    // What packaging writes for another executable: its bytes and its digest in runtime.json.
    const updated = Buffer.concat([bundled, Buffer.from('fictional update')])
    try {
      await writeFile(source, updated)
      await writeFile(
        metadata,
        JSON.stringify({
          ...JSON.parse(described.toString()),
          sha256: createHash('sha256').update(updated).digest('hex'),
        }),
      )
      const again = await preparePluginNodeRuntime({ resourcesRoot: resources, durableRoot })
      const keptAfter = (await runtimeFiles(again)).node
      expect(again.id).not.toBe(first.id)
      expect(keptAfter).not.toBe(keptBefore)
      expect((await readFile(keptAfter)).equals(updated)).toBe(true)
    } finally {
      await writeFile(source, bundled)
      await writeFile(metadata, described)
    }
  }, 30000)
})
