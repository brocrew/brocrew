// Run against built resources as shipped; never rebuild or patch the service under test.
import { createRequire } from 'node:module'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/** A run's own folder name, long enough that its plugin root cannot hold the service's sockets. */
const DEEP_NAME = `ps-${'d'.repeat(130)}-`
/** On macOS the user temporary folder is long enough to push an older service's owner socket past its 100-byte limit. */
const SHORT_PARENT = '/private/tmp'
export async function checkPackagedPluginService(resources, packages, { deepRoot = false } = {}) {
  if (deepRoot && process.platform !== 'darwin')
    throw new Error('The deep-root check is for macOS, where the sockets move to the cache folder')
  resources = await realpath(resources)
  const parent = process.platform === 'darwin' && !deepRoot ? SHORT_PARENT : tmpdir()
  const scratch = await realpath(await mkdtemp(join(parent, deepRoot ? DEEP_NAME : 'ps-')))
  const req = createRequire(join(root, 'apps/desktop/package.json'))
  const { build } = req(req.resolve('esbuild', { paths: [req.resolve('vite')] }))
  const harness = join(scratch, 'check.cjs')
  let passed = false
  try {
    await build({
      entryPoints: [join(root, 'apps/desktop/smoke/packaged-plugin-service.ts')],
      outfile: harness,
      bundle: true,
      platform: 'node',
      target: 'node24',
      format: 'cjs',
      plugins: [
        {
          name: 'standalone-node-sqlite',
          setup(builder) {
            builder.onResolve({ filter: /^better-sqlite3$/ }, () => ({
              path: join(root, 'apps/desktop/src/main/plugins/supervisor/sqlite-adapter.ts'),
            }))
          },
        },
      ],
    })
    // Keep timeout cleanup in the process that owns the real service child on Windows too.
    /** @type {{ smoke: typeof import('../apps/desktop/smoke/packaged-plugin-service').smoke }} */
    const harnessModule = req(harness)
    await harnessModule.smoke(resources, scratch, packages, deepRoot)
    passed = true
  } finally {
    if (passed) await rm(scratch, { recursive: true, force: true })
    else {
      console.error(`[plugin-service-check] retained ${scratch}`)
      if (process.platform === 'win32' && process.env.RUNNER_TEMP) {
        const evidence = join(process.env.RUNNER_TEMP, 'recovery-evidence', basename(scratch))
        for (const file of ['service.log', 'supervisor/owner.json']) {
          try {
            await mkdir(join(evidence, dirname(file)), { recursive: true })
            const source = join(scratch, 'p', file)
            const target = join(evidence, file)
            if (file === 'supervisor/owner.json') {
              const { version, epoch, phase, wire } = JSON.parse(await readFile(source, 'utf8'))
              await writeFile(target, JSON.stringify({ version, epoch, phase, wire }) + '\n')
            } else await copyFile(source, target)
          } catch {
            console.error(`[plugin-service-check] could not retain ${file}`)
          }
        }
      }
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const deepRoot = process.argv.includes('--deep-root')
  const args = process.argv.slice(2).filter((arg) => arg !== '--deep-root')
  if (!args[0]) throw new Error('Supply the built app Resources directory')
  await checkPackagedPluginService(resolve(args[0]), args[1] && resolve(args[1]), { deepRoot })
}
