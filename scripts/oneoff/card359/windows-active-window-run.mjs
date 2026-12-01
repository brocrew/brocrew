import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const pin = 'c348454a8acdc95da6305403b6535db07e51ca7b'
const tree = '19dd68c35f98779fd712e6a2e3bf42a4d5b909bf'
const [operation, checkoutArg, resultArg] = process.argv.slice(2)
if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true' ||
    process.env.RUNNER_ENVIRONMENT !== 'github-hosted' || !checkoutArg || !resultArg)
  throw new Error('Use an isolated GitHub-hosted Windows job.')
const checkout = resolve(checkoutArg)
const result = resolve(resultArg)
const desktop = join(checkout, 'apps', 'desktop')
const git = (...args) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8' }).trim()
if (git('rev-parse', 'HEAD') !== pin || git('rev-parse', 'HEAD^{tree}') !== tree)
  throw new Error('Unexpected public commit or tree.')
mkdirSync(result, { recursive: true })
const source = join(dirname(fileURLToPath(import.meta.url)), 'windows-active-window-probe.ts')
const edits = [
  ['index.ts', [
    ['const updateReopenAtLaunch =', 'windowsProbe.setPaths()\n\nconst updateReopenAtLaunch ='],
    ['      sayAtOnce(READY_LINE)', '      sayAtOnce(READY_LINE)\n      windowsProbe.start(database)'],
  ]],
  ['runtime-host-composition.ts', [
    ['      },\n    }),\n    (provider) => ({\n      list: () => listProviderConnections(database, provider, apiKeys.status(provider).set),', "      },\n    }, {\n      claude: { findProgram: () => { throw new Error('No provider program in the synthetic Windows measurement.') } },\n      codex: { resolveProgram: () => { throw new Error('No provider program in the synthetic Windows measurement.') } },\n    }),\n    (provider) => ({\n      list: () => listProviderConnections(database, provider, apiKeys.status(provider).set),"],
    ['  const sharedDiscovery = new SharedSkillDiscovery(', '  windowsProbe.writer(store)\n  const sharedDiscovery = new SharedSkillDiscovery('],
  ]],
]
const main = join(desktop, 'src', 'main')
function patch(input, before, after) {
  const offset = input.indexOf(before)
  if (offset < 0 || input.indexOf(before, offset + before.length) !== -1)
    throw new Error('Measurement anchor differs from the public tree: ' + before)
  return input.slice(0, offset) + after + input.slice(offset + before.length)
}
const digest = value => createHash('sha256').update(value).digest('hex')
if (operation === 'prepare') {
  if (git('status', '--porcelain', '--untracked-files=no'))
    throw new Error('Use a clean checkout before applying the diagnostic hooks.')
  const probe = readFileSync(source)
  writeFileSync(join(main, 'windows-active-window-probe.ts'), probe, { flag: 'wx' })
  for (const [file, replacements] of edits) {
    const path = join(main, file)
    let text = readFileSync(path, 'utf8')
    for (const [before, after] of replacements) text = patch(text, before, after)
    writeFileSync(path, "import { windowsProbe } from './windows-active-window-probe'\n" + text)
  }
  writeFileSync(join(result, 'pin.json'), JSON.stringify({
    pin, tree, probeSha256: digest(probe), hookDiffSha256: digest(git('diff', '--', 'apps/desktop/src/main')),
  }))
  console.log('CARD359_WINDOWS_PIN', pin, tree)
} else if (operation === 'run') {
  const meta = JSON.parse(readFileSync(join(result, 'pin.json'), 'utf8'))
  if (meta.pin !== pin || meta.tree !== tree ||
      meta.probeSha256 !== digest(readFileSync(join(main, 'windows-active-window-probe.ts'))) ||
      meta.hookDiffSha256 !== digest(git('diff', '--', 'apps/desktop/src/main')))
    throw new Error('The diagnostic projection differs from the prepared pin.')
  const electron = createRequire(join(desktop, 'package.json'))('electron')
  const trialFolders = []
  const launch = async (label, mode, rate, seconds) => {
    const directory = mkdtempSync(join(process.env.RUNNER_TEMP, 'c359-'))
    trialFolders.push(directory)
    const log = openSync(join(result, label + '.log'), 'wx')
    try {
      for (const name of ['home', 'appData', 'localAppData', 'tmp', 'data', 'work'])
        mkdirSync(join(directory, name))
      const appEnv = Object.fromEntries(
        ['SystemRoot', 'windir', 'PATH', 'PATHEXT', 'ComSpec', 'OS', 'NUMBER_OF_PROCESSORS']
          .filter(key => process.env[key] !== undefined)
          .map(key => [key, process.env[key]]),
      )
      Object.assign(appEnv, {
        HOME: join(directory, 'home'), USERPROFILE: join(directory, 'home'),
        APPDATA: join(directory, 'appData'), LOCALAPPDATA: join(directory, 'localAppData'),
        TMP: join(directory, 'tmp'), TEMP: join(directory, 'tmp'),
        BROCREW_SKIP_UPDATE_CHECK: '1',
        CARD359_WIN_ROOT: directory, CARD359_WIN_MODE: mode,
        CARD359_WIN_RATE: String(rate), CARD359_WIN_SECONDS: String(seconds),
      })
      const hidden = mode === 'stand-in' ? ['--brobot-hidden'] : []
      const app = spawn(electron, ['--user-data-dir=' + join(directory, 'data'), ...hidden, '.'], {
        cwd: desktop, env: appEnv, stdio: ['ignore', log, log],
      })
      const exit = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          try {
            execFileSync(join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
              ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' })
          } catch {}
        }, (seconds + 120) * 1000)
        app.once('error', (error) => { clearTimeout(timeout); reject(error) })
        app.once('exit', (code) => { clearTimeout(timeout); resolve(code) })
      })
      const receipt = join(directory, 'receipt.json')
      if (exit !== 0 || !existsSync(receipt))
        throw new Error(label + ' failed, app exit ' + exit + '. See its log.')
      const sample = JSON.parse(readFileSync(receipt, 'utf8'))
      if (sample.mode !== mode || sample.rate !== rate || sample.seconds !== seconds ||
          sample.rows !== rate * seconds || sample.streamMs > seconds * 1100)
        throw new Error(label + ' did not achieve the target stream rate.')
      const line = JSON.stringify({ label, pin, tree, ...sample })
      writeFileSync(join(result, label + '.json'), line + '\n', { flag: 'wx' })
      console.log('CARD359_WINDOWS_SAMPLE', line)
    } finally {
      closeSync(log)
    }
  }
  try {
    await launch('preflight-active', 'active', 21, 8)
    for (const [number, [rate, modes]] of [
      [21, ['stand-in', 'active']], [125, ['active', 'stand-in']],
      [21, ['active', 'stand-in']], [125, ['stand-in', 'active']],
    ].entries()) {
      for (const mode of modes) await launch(`pair-${number + 1}-${rate}-${mode}`, mode, rate, 90)
    }
  } finally {
    for (const directory of trialFolders) {
      try {
        rmSync(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 })
      } catch (error) {
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) throw error
        console.warn('CARD359_WINDOWS_CLEANUP_DEFERRED_TO_RUNNER', error.code)
      }
    }
  }
} else {
  throw new Error('Use prepare or run.')
}

