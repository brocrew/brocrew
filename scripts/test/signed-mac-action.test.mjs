import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import builderTools from '../../apps/desktop/build/builder-tools.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (path) => builderTools.loadYaml(readFileSync(join(root, path), 'utf8'))
const action = read('.github/actions/signed-mac/action.yml')
const steps = action.runs.steps
const build = steps.find((step) => step.name?.startsWith('Build and package'))

/**
 * Runs a step's bash with `command` replaced by a shell function that prints each call's
 * arguments, and returns one array per call. A function starts no interpreter: the Python
 * stand-in it replaced cost the first case about a second on hosted Windows (card 410).
 */
function callsOf(command, run, env) {
  const record = `${command}() { printf '%s\\0' "$@"; printf '\\n'; }\n`
  return execFileSync('bash', ['-c', record + run], {
    env: { ...process.env, ...env },
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\0').slice(0, -1))
}

function builderArguments() {
  const inputs = Object.fromEntries(
    Object.entries(action.inputs).map(([key, value]) => [key, value.default ?? '']),
  )
  Object.assign(inputs, { owner: 'brocrew', repo: 'brocrew', version: '0.2.22' })
  const env = {}
  for (const [name, value] of Object.entries(build.env)) {
    if (/^\$\{\{ inputs\./.test(value)) env[name] = inputs[value.slice(11, -3)]
  }
  return callsOf('pnpm', build.run, env)
}

// No flat limit: the case waits for bash to exit. The call is synchronous, so Vitest's timer could
// only fail it after that exit. Its cold start once took 5.1 s on hosted Windows (card 410).
it('keeps the release builder arguments unchanged with the default inputs', { timeout: 0 }, () => {
  expect(builderArguments()).toEqual([
    ['--filter', '@brobot2/desktop', 'run', 'build'],
    [
      '--filter',
      '@brobot2/desktop',
      'exec',
      'electron-builder',
      '--mac',
      'dmg',
      'zip',
      'dir',
      '--arm64',
      '--config',
      'electron-builder.yml',
      '-c.forceCodeSigning=true',
      '-c.mac.hardenedRuntime=true',
      '-c.mac.timestamp=http://timestamp.apple.com/ts01',
      '-c.mac.notarize=true',
      '-c.dmg.sign=true',
      '-c.artifactBuildCompleted=./build/notarize-dmg.mjs',
      '-c.extraMetadata.version=0.2.22',
      '-c.publish.provider=github',
      '-c.publish.owner=brocrew',
      '-c.publish.repo=brocrew',
      '--publish',
      'never',
    ],
  ])
})
