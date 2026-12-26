import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll } from 'vitest'
import { pluginSha256 } from '../src/main/plugins/package-digests'
import type { createPluginNodeHost, PluginNodeProcess } from '../src/main/plugins/node-host'
import { PLUGIN_HOST_SCRIPTS, preparePluginNodeRuntime } from '../src/main/plugins/node-runtime'
import { realPath } from '../src/main/plugins/private-files'
import { ownedPluginNodeProcess } from '../src/main/plugins/supervisor/node-host'

const nodeName = process.platform === 'win32' ? 'node.exe' : 'node'
async function writeRuntimeResources(root: string) {
  const resources = join(root, 'resources')
  const binary = await readFile(process.execPath)
  await mkdir(join(resources, 'plugin-node'), { recursive: true })
  await writeFile(join(resources, 'plugin-node', nodeName), binary)
  await writeFile(join(resources, 'plugin-node/LICENSE'), 'Fictional runtime fixture licence')
  await writeFile(
    join(resources, 'plugin-node/runtime.json'),
    JSON.stringify({
      format: 1,
      platform: process.platform,
      arch: process.arch,
      version: process.versions.node,
      sha256: pluginSha256(binary),
    }),
  )
  await mkdir(join(resources, 'plugin-host'))
  for (const name of PLUGIN_HOST_SCRIPTS)
    await copyFile(
      resolve(__dirname, '../resources/plugin-host', name),
      join(resources, 'plugin-host', name),
    )
}
// One runtime folder for the file. Its first preparation copies and verifies the whole runtime and
// its first start runs here, under the hook's limit: on hosted Windows that first-time work took
// up to 22 s right after a heavy earlier file (cause not named), though about 1 s on its own. Each
// case still runs the product's real preparation against it, which finds and verifies the kept copy.
let shared: string
export const prepareRuntime = () =>
  preparePluginNodeRuntime({
    resourcesRoot: join(shared, 'resources'),
    durableRoot: join(shared, 'runtimes'),
  })
beforeAll(async () => {
  shared = realPath(
    await mkdtemp(join(process.platform === 'win32' ? tmpdir() : '/tmp', 'fictional-runtime-')),
  )
  await writeRuntimeResources(shared)
  const runtime = await prepareRuntime()
  execFileSync(join(shared, 'runtimes', runtime.id, nodeName), ['--version'])
})
afterAll(async () => {
  // Windows can hold a program for a moment after it ended.
  if (shared) await rm(shared, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

/** A lifecycle runtime start that runs the installed package's own server under the Node host. */
export function startOnNodeHost(
  host: ReturnType<typeof createPluginNodeHost>,
  children: PluginNodeProcess[],
) {
  return async (spec: Parameters<typeof host.start>[0]) => {
    const child = await host.start(spec)
    children.push(child)
    const owned = ownedPluginNodeProcess(child)
    return {
      runId: child.runId,
      ready: () => child.ready(),
      exited: owned.exited,
      async stop() {
        await owned.stop()
      },
    }
  }
}
