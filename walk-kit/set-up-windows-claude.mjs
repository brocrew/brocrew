import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

if (process.env.GITHUB_ACTIONS !== 'true' ||
    process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
    process.platform !== 'win32') {
  throw new Error('The fixture requires a disposable hosted Windows runner.')
}

const provider = 'walk-kit/node_modules/@anthropic-ai/claude-agent-sdk-win32-x64'
const binaries = readdirSync(provider, { recursive: true }).filter((file) => basename(file) === 'claude.exe')
if (binaries.length !== 1) throw new Error('Expected one native Claude binary in the pinned SDK package.')

const installed = join(process.env.RUNNER_TEMP, 'fictional-walk-home', '.local', 'bin')
mkdirSync(installed, { recursive: true })
const app = join(installed, 'claude.exe')
copyFileSync(join(provider, binaries[0]), app)
writeFileSync('out/local-claude-version.txt', execFileSync(app, ['--version'], { encoding: 'utf8' }))
