import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { PluginWorkspaceLease } from '../src/main/plugins/supervisor/client'
import { createPluginSupervisorLauncher } from '../src/main/plugins/supervisor/launcher'
import {
  PluginStartupError,
  pluginFailureCause,
  pluginStartupDiagnostic,
} from '../src/main/plugins/startup-failure'

const runtime = vi.hoisted(() => ({ node: process.execPath }))
vi.mock('../src/main/plugins/node-runtime', () => ({
  preparePluginNodeRuntime: async () => ({ id: 'a'.repeat(64), version: process.versions.node }),
  runtimeFiles: async () => ({ node: runtime.node }),
}))
let root = ''
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true })
})
/** Starts the supervisor from `entry` as its program, and waits for the attachment to fail. */
async function launched(entry: (folder: string) => string) {
  root = await realpath(
    await mkdtemp(
      join(process.platform === 'win32' ? tmpdir() : '/tmp', 'fictional-launch-failure-'),
    ),
  )
  const workspaceRoot = join(root, 'workspace')
  const resourcesRoot = join(root, 'resources')
  await mkdir(workspaceRoot)
  await mkdir(join(resourcesRoot, 'plugin-supervisor'), { recursive: true })
  await writeFile(join(resourcesRoot, 'plugin-supervisor/entry.cjs'), entry(root))
  const options = {
    root: join(root, 'global'),
    workspaceRoot,
    generation: randomUUID(),
    build: 'fictional-build',
  }
  const launch = vi.fn(
    createPluginSupervisorLauncher({
      root: options.root,
      workspaceRoots: [workspaceRoot],
      resourcesRoot,
    }),
  )
  const error = await PluginWorkspaceLease.attach({ ...options, launch }).catch(
    (error: unknown) => error,
  )
  return { launch, error }
}
it.each(['exit', 'spawn'] as const)(
  'refuses after one real child %s failure, keeping the actual diagnostic',
  async (failure) => {
    const { launch, error } = await launched((folder) => {
      runtime.node = failure === 'exit' ? process.execPath : join(folder, 'absent-node')
      return "require('fictional-missing-startup-module')"
    })
    expect(launch).toHaveBeenCalledOnce()
    expect(error).toMatchObject({ code: 'unavailable' })
    const cause = (error as Error).cause
    expect(cause).toBeInstanceOf(PluginStartupError)
    expect(cause).toMatchObject({ reason: 'service-start' })
    expect(pluginStartupDiagnostic(cause)).toEqual({
      exitCode: failure === 'exit' ? 1 : null,
      signal: null,
      stderr:
        failure === 'exit' ? "Error: Cannot find module 'fictional-missing-startup-module'" : null,
    })
    if (failure === 'spawn') expect(pluginFailureCause(error)).toContain('ENOENT')
  },
)
it('starts the supervisor with the app’s own home and temporary folders', async () => {
  let seen = ''
  await launched((folder) => {
    runtime.node = process.execPath
    seen = join(folder, 'seen.json')
    return `require('node:fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify({home: process.env.HOME, profile: process.env.USERPROFILE, temporary: require('node:os').tmpdir()})); process.exit(1)`
  })
  expect(JSON.parse(await readFile(seen, 'utf8'))).toEqual({
    home: process.env.HOME,
    profile: process.env.USERPROFILE,
    temporary: tmpdir(),
  })
})
