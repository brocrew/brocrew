import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const pin = '313daa3e7f79455151f102611742462f5f8c5176'
const tree = 'd0ae9ab2d1cacfbdf316fef55599e3934e0b5f19'
const [operation, checkoutArg, evidenceArg] = process.argv.slice(2)
if (!checkoutArg || !evidenceArg) throw new Error('Use prepare or run with checkout and evidence paths.')
const checkout = resolve(checkoutArg)
const evidence = resolve(evidenceArg)
const desktop = join(checkout, 'apps', 'desktop')
const main = join(desktop, 'src', 'main')
const git = (...args) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8' }).trim()
const digest = value => createHash('sha256').update(value).digest('hex')

function replaceOnce(text, before, after) {
  const offset = text.indexOf(before)
  if (offset === -1 || text.indexOf(before, offset + before.length) !== -1)
    throw new Error('Probe anchor differs from public source: ' + before)
  return text.slice(0, offset) + after + text.slice(offset + before.length)
}

function writeSource(path, text) {
  writeFileSync(join(main, path), text)
}

function readSource(path) {
  return readFileSync(join(main, path), 'utf8')
}

function sourcePin() {
  return {
    worker: digest(readSource('storage.worker.ts')),
    small: digest(readSource('quit-probe-close.worker.ts')),
    handler: digest(readSource('quit-probe-handler.ts')),
    probe: digest(readSource('quit-probe-main.ts')),
    edits: digest(git('diff', '--', 'apps/desktop/src/main')),
  }
}

function prepare() {
  if (git('status', '--porcelain')) throw new Error('Use a clean disposable checkout.')
  let worker = readSource('storage.worker.ts')
  const header = "        if (request.kind === 'close') {"
  const next = '        let stopped = false'
  const start = worker.indexOf(header)
  const end = worker.indexOf(next)
  if (start < 0 || end < start || !worker.slice(start, end).endsWith('        }\n'))
    throw new Error('Close branch differs from public source')
  let handler = worker.slice(start + header.length + 1, end - '        }\n'.length)
    .split('\n').map(line => line.slice(8)).join('\n')
  handler = replaceOnce(handler, '    const database = new Database', '    mark("openStart")\n    const database = new Database')
  handler = replaceOnce(handler, "      database.pragma('schema_version'", "      mark('schemaStart')\n      database.pragma('schema_version'")
  handler = replaceOnce(handler, '      port.postMessage({ ready: true })', '      mark("readySent")\n      port.postMessage({ ready: true, marks })')
  handler = replaceOnce(handler, '      if ((await go).checkpoint) closeDatabase(database)', '      const { checkpoint } = await go\n      mark("goReceived")\n      if (checkpoint) closeDatabase(database, mark)')
  handler = replaceOnce(handler, '    port.postMessage({ ok: true })', '    mark("doneSent")\n    port.postMessage({ ok: true, marks })')
  writeSource('quit-probe-handler.ts', `import Database from 'better-sqlite3'
import type { MessagePort } from 'node:worker_threads'
import { closeDatabase } from './db/close-database'
import { clock } from './quit-probe-clock'
export async function finishQuit(port: MessagePort, request: { file: string }, entry: number) {
  const marks: Record<string, number> = { entry }
  const mark = (phase: string) => { marks[phase] = clock() }
${handler}}
`)
  writeSource('quit-probe-clock.ts', "export const clock = () => Number(process.hrtime.bigint()) / 1e6\n")
  worker = worker.slice(0, start) + `${header}
          await finishQuit(port, request, entry)
          return
        }
` + worker.slice(end)
  worker = replaceOnce(worker, "import Database from 'better-sqlite3'\n", '')
  worker = replaceOnce(worker, "import { closeDatabase } from './db/close-database'\n", '')
  worker = replaceOnce(worker, 'const port = parentPort', `import { clock } from './quit-probe-clock'
import { finishQuit } from './quit-probe-handler'

const entry = clock()
const port = parentPort`)
  writeSource('storage.worker.ts', worker)
  writeSource('quit-probe-close.worker.ts', `import './worker-memory'
import { parentPort, workerData } from 'node:worker_threads'
import { clock } from './quit-probe-clock'
import { finishQuit } from './quit-probe-handler'

const entry = clock()
if (parentPort) {
  const port = parentPort
  void finishQuit(port, workerData.maintenance, entry).finally(() => port.close())
}
`)

  let close = readSource('db/close-database.ts')
  close = replaceOnce(close, 'closeDatabase(db: AppDatabase)', 'closeDatabase(db: AppDatabase, mark: (phase: string) => void = () => {})')
  close = replaceOnce(close, '  const [result]', "  mark('checkpointStart')\n  const [result]")
  close = replaceOnce(close, '  if (result ===', "  mark('checkpointEnd')\n  if (result ===")
  close = replaceOnce(close, '  db.close()', "  db.close()\n  mark('workerDbClosed')")
  writeSource('db/close-database.ts', close)

  let parent = readSource('storage/workspace-closing.ts')
  parent = replaceOnce(parent, '        ready = true', '        ready = true\n        mark("readyReceived")')
  parent = replaceOnce(parent, '          database.close()', '          mark("mainCloseStart")\n          database.close()\n          mark("mainCloseEnd")')
  writeSource('storage/workspace-closing.ts', "import { mark } from '../quit-probe-main'\n" + parent)

  let index = readSource('index.ts')
  index = replaceOnce(index, '      sayAtOnce(READY_LINE)', '      sayAtOnce(READY_LINE)\n      arrangeQuit(db!)')
  index = replaceOnce(index, '    await closeWorkspaceDatabase(db, storageWorker)', `    const start = process.env.CARD359_CLOSE_ENTRY === 'small'
      ? (options: Parameters<typeof startStorageWorker>[0]) =>
          withWorkerMemory('storage', () => startSmallWorker(options))
      : storageWorker
    await closeWorkspaceDatabase(db, (options) => watchWorker(() => start(options)))
    mark('closeResolved')`)
  writeSource('index.ts', `import startSmallWorker from './quit-probe-close.worker?nodeWorker'
import { arrangeQuit, mark, watchWorker } from './quit-probe-main'
` + index)

  const providers = readSource('runtime-host-composition.ts')
  writeSource('runtime-host-composition.ts', replaceOnce(providers,
    '    }),\n    (provider) => ({\n      list: () => listProviderConnections(database, provider, apiKeys.status(provider).set),',
    `    }, {
      claude: { findProgram: () => { throw new Error('No provider program in the Quit measurement.') } },
      codex: { resolveProgram: () => { throw new Error('No provider program in the Quit measurement.') } },
    }),
    (provider) => ({
      list: () => listProviderConnections(database, provider, apiKeys.status(provider).set),`))

  writeSource('quit-probe-main.ts', `import { app } from 'electron'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import type { Worker } from 'node:worker_threads'
import type { AppDatabase } from './db/connection'
import { clock } from './quit-probe-clock'

const marks: Record<string, number> = {}
const mark = (phase: string) => { marks[phase] = clock() }
const bytesAt = (file: string) => statSync(file, { throwIfNoEntry: false })?.size ?? 0

export { mark }
export function watchWorker(start: () => Worker): Worker {
  mark('workerStart')
  const worker = start()
  mark('workerConstructed')
  worker.once('online', () => mark('online'))
  worker.on('message', (message) => {
    if (message.marks) Object.assign(marks, message.marks)
    if (message.ok === true) mark('doneReceived')
  })
  worker.once('exit', (code) => {
    mark('workerExit')
    marks.workerExitCode = code
  })
  return worker
}

export function arrangeQuit(database: AppDatabase): void {
  const walFile = database.name + '-wal'
  const rows = Number(process.env.CARD359_CLOSE_ROWS)
  if (database.name !== join(process.env.CARD359_CLOSE_DATA!, 'brobot2.sqlite'))
    throw new Error('The Quit measurement did not open its fixture.')
  setTimeout(() => {
    database.pragma('wal_autocheckpoint=0')
    database.exec('CREATE TABLE quit_timing_fixture (body BLOB NOT NULL)')
    const insert = database.prepare('INSERT INTO quit_timing_fixture VALUES (zeroblob(?))')
    database.transaction(() => {
      for (let index = 0; index < rows; index++) insert.run(1024 * 1024)
    })()
    const walBefore = bytesAt(walFile)
    app.once('quit', (_event, code) => {
      mark('appQuit')
      console.log('CARD359_QUIT ' + JSON.stringify({
        marks, walBefore, walAfter: bytesAt(walFile), rows, exitCode: code,
      }))
    })
    mark('quitRequested')
    app.quit()
  }, 2500)
}
`)
  const files = { ...sourcePin(), clock: digest(readSource('quit-probe-clock.ts')) }
  writeFileSync(join(evidence, 'pin.json'), JSON.stringify({ pin, tree, files }, null, 2) + '\n')
}

async function run() {
  const receipt = JSON.parse(readFileSync(join(evidence, 'pin.json'), 'utf8'))
  if (receipt.pin !== pin || receipt.tree !== tree || JSON.stringify(receipt.files) !==
      JSON.stringify({ ...sourcePin(), clock: digest(readSource('quit-probe-clock.ts')) }))
    throw new Error('The diagnostic sources differ from the prepared pin.')
  const electron = createRequire(join(desktop, 'package.json'))('electron')
  for (const [number, [rows, order]] of [
    [1, ['stock', 'small']],
    [32, ['small', 'stock']],
    [1, ['small', 'stock']],
    [32, ['stock', 'small']],
    [1, ['stock', 'small']],
    [32, ['small', 'stock']],
  ].entries()) {
    for (const variant of order) {
      const label = `pair-${number + 1}-${rows}-${variant}`
      const folder = mkdtempSync(join(process.env.RUNNER_TEMP, 's2-quit-'))
      const data = join(folder, 'data')
      const temp = join(folder, 'tmp')
      const home = join(folder, 'home')
      for (const path of [data, temp, home]) mkdirSync(path)
      const logPath = join(evidence, label + '.log')
      const log = openSync(logPath, 'wx')
      const started = process.hrtime.bigint()
      try {
        const child = spawn(electron, ['--user-data-dir=' + data, '--brobot-hidden', '.'], {
          cwd: desktop,
          env: {
            PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
            HOME: home,
            TMPDIR: temp,
            BROCREW_SKIP_UPDATE_CHECK: '1',
            CARD359_CLOSE_DATA: data,
            CARD359_CLOSE_ROWS: String(rows),
            CARD359_CLOSE_ENTRY: variant,
          },
          stdio: ['ignore', log, log],
        })
        const status = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => child.kill('SIGKILL'), 75_000)
          child.once('error', error => { clearTimeout(timer); reject(error) })
          child.once('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal }) })
        })
        const exitAt = Number(process.hrtime.bigint()) / 1e6
        const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6
        const lines = readFileSync(logPath, 'utf8').split('\n').filter(line => line.startsWith('CARD359_QUIT '))
        if (status.code !== 0 || lines.length !== 1)
          throw new Error(label + ' failed normal Quit: ' + JSON.stringify(status) + '. See ' + logPath)
        const sample = JSON.parse(lines[0].slice('CARD359_QUIT '.length))
        const { marks } = sample
        const phases = ['quitRequested', 'workerStart', 'entry', 'openStart', 'schemaStart',
          'readySent', 'readyReceived', 'mainCloseStart', 'mainCloseEnd', 'goReceived',
          'checkpointStart', 'checkpointEnd', 'workerDbClosed', 'doneSent', 'doneReceived',
          'workerExit', 'closeResolved', 'appQuit']
        if (marks.workerExitCode !== 0 || sample.exitCode !== 0 || sample.rows !== rows ||
            sample.walBefore < rows * 1024 * 1024 || sample.walAfter !== 0 ||
            phases.some((phase, index) => !Number.isFinite(marks[phase]) ||
              (index > 0 && marks[phase] < marks[phases[index - 1]])))
          throw new Error(label + ' did not complete the entire WAL handshake. See ' + logPath)
        const file = join(data, 'brobot2.sqlite')
        const postExitWalBytes = statSync(file + '-wal', { throwIfNoEntry: false })?.size ?? 0
        if (postExitWalBytes !== 0) throw new Error(label + ' left a WAL after exit.')
        const reopened = execFileSync('python3', ['-c', `
import json
from pathlib import Path
import sqlite3
import sys
with sqlite3.connect(Path(sys.argv[1]).as_uri() + '?immutable=1', uri=True) as db:
    integrity = db.execute('PRAGMA quick_check').fetchall()
    counts = db.execute('SELECT count(*),sum(length(body)) FROM quit_timing_fixture').fetchone()
    print(json.dumps([integrity, counts], separators=(',', ':')))
`, file], { encoding: 'utf8' }).trim()
        if (reopened !== JSON.stringify([[['ok']], [rows, rows * 1024 * 1024]]))
          throw new Error(label + ' did not retain the fixture after Quit.')
        const result = JSON.stringify({ label, variant, rows, pin, tree, elapsedMs, exitAt, ...sample, reopened })
        writeFileSync(join(evidence, label + '.json'), result + '\n', { flag: 'wx' })
        console.log('CARD359_QUIT_TRIAL', result)
      } finally {
        closeSync(log)
      }
    }
  }
}

if (git('rev-parse', 'HEAD') !== pin || git('rev-parse', 'HEAD^{tree}') !== tree)
  throw new Error('Unexpected public pin.')
if (operation !== 'project' &&
    (process.platform !== 'darwin' || process.arch !== 'arm64' ||
     process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
     !process.env.RUNNER_TEMP))
  throw new Error('Use the isolated GitHub macOS ARM runner.')
mkdirSync(evidence, { recursive: true })
if (operation === 'prepare' || operation === 'project') prepare()
else if (operation === 'run') await run()
else throw new Error('Use prepare or run.')
