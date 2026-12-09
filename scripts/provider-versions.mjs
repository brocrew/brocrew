import { execFileSync } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import providers from './provider-versions.json' with { type: 'json' }

function versionTuple(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Expected a stable version, got ${version}`)
  return version.split('.').map(Number)
}

function newer(version, pinned) {
  const latest = versionTuple(version)
  const current = versionTuple(pinned)
  const firstDifference = latest.findIndex((part, index) => part !== current[index])
  return firstDifference !== -1 && latest[firstDifference] > current[firstDifference]
}

function atVersion(template, version) {
  return template.replace('{version}', version)
}

function pinVersion(root, pin) {
  const manifest = JSON.parse(readFileSync(join(root, pin.file), 'utf8'))
  const spec = manifest[pin.section]?.[pin.name]
  const [prefix, suffix] = pin.spec.split('{version}')
  const version = spec?.slice(prefix.length, spec.length - suffix.length)
  if (version === undefined || atVersion(pin.spec, version) !== spec) {
    throw new Error(`Unexpected pin for ${pin.name} in ${pin.file}`)
  }
  versionTuple(version)
  return version
}

function updatePins(root, pins, version) {
  for (const pin of pins) {
    const file = join(root, pin.file)
    const manifest = JSON.parse(readFileSync(file, 'utf8'))
    manifest[pin.section][pin.name] = atVersion(pin.spec, version)
    writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n')
  }
}

export async function watchProviders({ root, rows, latest, prepare, report }) {
  let failed = false
  for (const row of rows) {
    try {
      const pinned = pinVersion(root, row.pins[0])
      if (row.pins.some((pin) => pinVersion(root, pin) !== pinned)) {
        throw new Error('Configured pins disagree')
      }
      const version = await latest(row.package)
      report(`${row.id}: pinned ${pinned}, latest ${version}`)
      if (newer(version, pinned)) {
        await prepare(row, pinned, version, (candidate) => updatePins(candidate, row.pins, version))
      }
    } catch (error) {
      report(`${row.id}: failed — ${error.message}`)
      failed = true
    }
  }
  return !failed
}

export function run(cwd, command, args, { capture = false, env = process.env, timeout } = {}) {
  const options = {
    cwd,
    env,
    encoding: 'utf8',
    stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
  }
  if (timeout === undefined) return execFileSync(command, args, options)
  // Ubuntu 26.04's default timeout can leave descendants alive after SIGKILL (uutils #15768).
  const gnuTimeout = existsSync('/usr/bin/gnutimeout') ? '/usr/bin/gnutimeout' : 'timeout'
  try {
    return execFileSync(
      gnuTimeout,
      ['--verbose', '--signal=KILL', `${timeout / 1000}s`, command, ...args],
      options,
    )
  } catch (error) {
    if (error.signal === 'SIGKILL' || error.status === 137)
      throw new Error(`Killed while running: ${command} ${args.join(' ')}`, { cause: error })
    throw error
  }
}

async function latest(packageName) {
  const url = `https://registry.npmjs.org/${encodeURIComponent(packageName)}/latest`
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`npm returned HTTP ${response.status} for ${packageName}`)
  return (await response.json()).version
}

function generateProtocol(candidate, scratch, protocol, pinned, version, runWithinBudget) {
  const file = join(candidate, protocol.file)
  const contents = readFileSync(file, 'utf8')
  const oldLine = atVersion(protocol.line, pinned)
  const lines = contents.split('\n')
  const line = lines.indexOf(oldLine)
  if (line === -1) throw new Error(`Expected ${oldLine} in ${protocol.file}`)
  lines[line] = atVersion(protocol.line, version)
  writeFileSync(file, lines.join('\n'))

  runWithinBudget(scratch, 'npm', [
    'install',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    atVersion(protocol.package, version),
  ])
  const binary = join(scratch, protocol.binary)
  const home = join(scratch, 'home')
  mkdirSync(home)
  const env = { ...process.env, HOME: home, [protocol.homeVariable]: home }
  const actual = runWithinBudget(candidate, binary, ['--version'], { capture: true, env }).trim()
  if (actual !== atVersion(protocol.versionOutput, version)) {
    throw new Error(`Unexpected protocol generator version: ${actual}`)
  }
  runWithinBudget(candidate, 'pnpm', ['run', protocol.generate, '--binary', binary], { env })
  return () =>
    runWithinBudget(candidate, 'pnpm', ['run', protocol.check, '--binary', binary], { env })
}

async function main(root, output) {
  mkdirSync(output, { recursive: true })
  const results = join(output, 'results.txt')
  const report = (line) => {
    console.log(line)
    appendFileSync(results, line + '\n')
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + '\n\n')
  }
  const base = run(root, 'git', ['rev-parse', 'HEAD'], { capture: true }).trim()
  report(`Patches prepared from ${base} for normal review and release checks.`)
  return watchProviders({
    root,
    rows: providers,
    latest,
    report,
    prepare(row, pinned, version, writePins) {
      // Leave room under the workflow deadline for the next provider and artifact upload.
      const deadline = performance.now() + (14 * 60_000) / providers.length
      const runWithinBudget = (cwd, command, args, options) => {
        const timeout = Math.floor(deadline - performance.now())
        if (timeout <= 0) throw new Error('Candidate preparation timed out')
        return run(cwd, command, args, { ...options, timeout })
      }
      const scratch = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'provider-update-'))
      const candidate = join(scratch, 'checkout')
      try {
        runWithinBudget(root, 'git', ['clone', '--quiet', '--shared', '--', root, candidate])
        writePins(candidate)
        runWithinBudget(candidate, 'pnpm', ['install', '--no-frozen-lockfile', '--ignore-scripts'])
        runWithinBudget(candidate, 'node', ['scripts/third-party-notices.mjs'])
        const checkProtocol =
          row.protocol &&
          generateProtocol(candidate, scratch, row.protocol, pinned, version, runWithinBudget)

        runWithinBudget(candidate, 'git', ['add', '--all'])
        const filename = `${row.id}-${version}.patch`
        const patch = join(scratch, filename)
        runWithinBudget(candidate, 'git', ['diff', '--cached', '--binary', `--output=${patch}`])
        renameSync(patch, join(output, filename))
        report(`${row.id}: prepared ${filename}`)

        checkProtocol?.()
        runWithinBudget(candidate, 'pnpm', ['--filter', '@brobot2/runtime', 'typecheck'])
        report(`${row.id}: early checks passed`)
      } finally {
        try {
          rmSync(scratch, { recursive: true, force: true })
        } catch (error) {
          report(`${row.id}: scratch cleanup failed — ${error.message}`)
          process.exitCode = 1
        }
      }
    },
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!(await main(process.cwd(), resolve(process.argv[2])))) process.exitCode = 1
}
