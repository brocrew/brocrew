import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, statfsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundleAWorker } from '../helpers/bundle-a-worker.ts'

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted')
  throw new Error('This runs on a hosted runner only.')

const app = fileURLToPath(new URL('../../', import.meta.url))
const work = process.argv[2]
mkdirSync(work, { recursive: true })
const file = join(work, 'fictional.sqlite')
const program = await bundleAWorker('test/scratch/search-index-reopen.ts', work, 'measure.cjs')
const helper = await bundleAWorker('src/main/db/past-work-search.worker.ts', work, 'helper.cjs')
const require = createRequire(join(app, 'package.json'))
const electron = require('electron')
const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', APP_FOLDER: app }
const probe = spawnSync(
  electron,
  ['-e', `new (require(${JSON.stringify(require.resolve('better-sqlite3'))}))(':memory:').close()`],
  { env, stdio: 'ignore' },
)
const engine = probe.status === 0 ? electron : process.execPath
console.log(engine === electron ? 'Engine: app Electron' : 'Engine: Node')
const disk = statfsSync(work)
const freeGiB = (disk.bavail * disk.bsize) / 1024 ** 3
const gib = Math.min(22, Math.floor((freeGiB - 6) * 10) / 10)
if (gib < 18) throw new Error(`Too little space for the large fixture: ${gib} GiB`)
execFileSync(engine, [program, 'build', file, String(gib), '1'], { env, stdio: 'inherit' })
execFileSync(engine, [program, 'measure', file, helper], { env, stdio: 'inherit' })
