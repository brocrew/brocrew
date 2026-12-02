// The Review and reload gates both stop the plugin service with the same one-request program,
// bundled by the pinned native esbuild before the source is projected. Shared here so there is one copy.
import path from 'node:path'
import { createRequire } from 'node:module'
import { esbuildInvocation } from './tool-entry.mjs'
import { prepareNativeEsbuild } from './native-dependency.mjs'
import { demand, readFile } from './contract.mjs'
import { command } from './processes.mjs'

export function prepareNative(root, repo) {
  const req = createRequire(path.join(repo, 'apps/desktop/package.json'))
  const manifest = req.resolve('esbuild/package.json', { paths: [req.resolve('vite')] })
  const nativeRequire = createRequire(manifest)
  return prepareNativeEsbuild({
    root,
    repo,
    manifest,
    resolveNative: (name) => nativeRequire.resolve(name),
    platform: process.platform,
    arch: process.arch,
  })
}
/** Bundle service-stop-entry.ts with the held native esbuild; returns the bundle's path. */
export async function bundleServiceStopper({ root, repo, records, native }) {
  const stopper = path.join(root, 'service-stop.cjs')
  const launch = esbuildInvocation(
    native.program,
    [
      path.join(repo, 'scripts/gates/plugin-v2/service-stop-entry.ts'),
      '--bundle',
      '--platform=node',
      '--format=cjs',
      `--outfile=${stopper}`,
      '--log-level=error',
    ],
    readFile(native.program, 64 * 1024 * 1024),
    process.platform,
    process.arch,
  )
  await command(launch.program, launch.args, root, records, { cwd: repo })
  demand(native.recheck() === launch.program)
  return stopper
}
