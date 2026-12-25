import { spawnSync } from 'node:child_process'
import { mkdtemp, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronLog from 'electron-log'
import { afterEach, expect, it, vi } from 'vitest'
import {
  A_SLOW_WINDOW_READ_US,
  slowReadsOnly,
  startWindowReader,
} from '../src/main/db/start-window-reader'
import {
  appLogFile,
  createDatabaseWriteLog,
  debugIsOn,
  logDebug,
  logError,
  logInfo,
  openLog,
  readDebugChoice,
  saveDebugChoice,
  setDebug,
} from '../src/main/logging/log'
import startWorker from '../src/main/db/window-reader.worker?nodeWorker'
import { buildPluginSupervisor } from '../../../scripts/build-plugin-supervisor.mjs'
import { wrapUnknown } from '@brobot2/runtime'

vi.mock('../src/main/db/window-reader.worker?nodeWorker', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    default: vi.fn(() => Object.assign(new EventEmitter(), { threadId: 77, postMessage: vi.fn() })),
  }
})

const folders: string[] = []
const folder = async () => {
  const made = await mkdtemp(join(tmpdir(), 'brocrew-log-'))
  folders.push(made)
  return made
}
afterEach(async () => {
  await Promise.all(folders.splice(0).map((one) => rm(one, { recursive: true, force: true })))
})
const text = (file: string) => readFile(file, 'utf8').catch(() => '')

const loggerSource = fileURLToPath(new URL('../src/main/logging/log.ts', import.meta.url))

it.each([false, true])(
  'logs unknown events from either provider with Debug mode %s',
  async (debug) => {
    const file = appLogFile(await folder())
    openLog(file, { debug, console: false })
    for (const provider of ['claude', 'codex']) {
      wrapUnknown(
        provider,
        { detail: `${provider} fictional unknown payload` },
        'unrecognized',
        'future_event',
      )
    }
    await vi.waitFor(async () => {
      const written = await text(file)
      expect(written).toContain('claude fictional unknown payload')
      expect(written).toContain('codex fictional unknown payload')
    })
  },
)
const run = (script: string, ...args: string[]) =>
  spawnSync(process.execPath, ['--experimental-strip-types', '-e', script, loggerSource, ...args], {
    encoding: 'utf8',
    timeout: 5000,
  })

it.each([true, false])(
  'copies console warnings/errors to the file without changing console output (transport %s)',
  async (enabled) => {
    const file = appLogFile(await folder())
    const child = run(
      `
    const events = ['uncaughtException', 'unhandledRejection', 'uncaughtExceptionMonitor']
    const counts = () => events.map(event => process.listenerCount(event))
    const before = counts()
    const logger = require(process.argv[1])
    console.warn('fictional before file')
    const options = { console: process.argv[3] === 'true' }
    logger.openLog(process.argv[2], options)
    logger.openLog(process.argv[2], options)
    console.warn('fictional warning %s', 'value')
    console.error('fictional error')
    logger.logWarn('test', 'fictional structured warning')
    process.stdout.write(JSON.stringify({ before, after: counts() }))
  `,
      file,
      String(enabled),
    )
    expect(child.status, child.stderr).toBe(0)
    const counts = JSON.parse(child.stdout)
    expect(counts.after).toEqual([counts.before[0], counts.before[1], counts.before[2] + 1])
    expect(child.stderr.match(/fictional before file/g)).toHaveLength(1)
    expect(child.stderr.match(/fictional warning value/g)).toHaveLength(1)
    expect(child.stderr.match(/fictional error/g)).toHaveLength(1)
    expect(child.stderr.includes('fictional structured warning')).toBe(enabled)
    const written = await text(file)
    expect(written).not.toContain('fictional before file')
    expect(written.match(/fictional warning/g)).toHaveLength(1)
    expect(written.match(/fictional error/g)).toHaveLength(1)
    expect(written.match(/fictional structured warning/g)).toHaveLength(1)
  },
)

it.each(['throw', 'reject', 'existing handler', 'existing rejection handler'] as const)(
  'observes an uncaught %s without changing its handling',
  async (mode) => {
    const file = appLogFile(await folder())
    const rejection = mode === 'reject' || mode === 'existing rejection handler'
    const action = rejection
      ? "Promise.reject(new Error('fictional rejection'))"
      : "setImmediate(() => { throw new Error('fictional uncaught') })"
    const handler = mode.startsWith('existing')
      ? `process.on('${rejection ? 'unhandledRejection' : 'uncaughtException'}', error => {
        console.error(error.message)
        process.exitCode = 23
        process.stdout.write('handled')
      })`
      : ''
    const baseline = run(`${handler}; ${action}`)
    const child = run(
      `
    ${handler}
    const logger = require(process.argv[1])
    logger.openLog(process.argv[2], { sync: !process.argv[3].startsWith('existing'), console: false })
    ${action}
  `,
      file,
      mode,
    )
    expect(child.status).toBe(baseline.status)
    expect(child.stdout).toBe(baseline.stdout)
    const written = await text(file)
    expect(written).toContain(rejection ? 'fictional rejection' : 'fictional uncaught')
    expect(written).toContain(
      mode === 'existing rejection handler'
        ? '(console)'
        : rejection
          ? '(unhandledRejection)'
          : '(uncaughtException)',
    )
    expect(written.match(/\[error\]/g)).toHaveLength(mode === 'existing handler' ? 2 : 1)
  },
)

it('keeps console output when the file cannot be opened, without recursive reporting', async () => {
  const parent = join(await folder(), 'ordinary-file')
  await writeFile(parent, 'fictional file')
  const child = run(
    `
    const logger = require(process.argv[1])
    logger.openLog(process.argv[2], { sync: true })
    console.error('fictional write failure')
  `,
    join(parent, 'brocrew.log'),
  )
  expect(child.status, child.stderr).toBe(0)
  expect(child.stderr.match(/fictional write failure/g)).toHaveLength(1)
  expect(child.stderr).not.toContain('Maximum call stack')
})

it('writes the standalone service log outside a package tree', async () => {
  const root = await folder()
  const file = join(root, 'service.log')
  const child = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '-e',
      `
      const logger = require(process.argv[1])
      logger.openLog(process.argv[2], { sync: true, console: false })
      logger.logInfo('drain', 'child-proofs', { state: 'complete' })
      logger.logError('drain', 'stopped-write', { errno: 'EPERM' })
      `,
      loggerSource,
      file,
    ],
    { cwd: root, encoding: 'utf8', timeout: 5000 },
  )
  expect(child.status, child.stderr).toBe(0)
  const written = await text(file)
  expect(written).toContain('child-proofs')
  expect(written).toContain('stopped-write')
  expect(written).toContain('EPERM')
  expect(child.stderr).toBe('')
})

it('writes nothing, and makes no file, until a process opens its log', async () => {
  const root = await folder()
  const child = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '-e',
      "require(process.argv[1]).logError('test', 'before any file is chosen')",
      loggerSource,
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        HOME: root,
        USERPROFILE: root,
        APPDATA: root,
        LOCALAPPDATA: root,
        XDG_CONFIG_HOME: root,
        XDG_STATE_HOME: root,
      },
      encoding: 'utf8',
      timeout: 5000,
    },
  )
  expect(child.status, child.stderr).toBe(0)
  expect(await readdir(root, { recursive: true })).toEqual([])
})

it('always keeps errors and info, keeps debug detail only in Debug mode, and shows the line plainly', async () => {
  const file = appLogFile(await folder())
  openLog(file, { console: false })
  expect(debugIsOn()).toBe(false)
  logDebug('test', 'detail while off')
  logInfo('test', 'an info line', { call: 7 })
  logError('test', 'an error line', { error: 'it broke' })
  await vi.waitFor(async () => expect(await text(file)).toContain('it broke'))
  let written = await text(file)
  expect(written).toContain('an info line')
  expect(written).toContain('call: 7')
  expect(written).toMatch(
    /\[\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z\] \[error\] \(test\) an error line/,
  )
  expect(written).not.toContain('detail while off')
  setDebug(true)
  expect(debugIsOn()).toBe(true)
  logDebug('test', 'detail while on')
  await vi.waitFor(async () => expect(await text(file)).toContain('detail while on'))
  written = await text(file)
  expect(written).toContain('detail while on')
})

it.each([false, true])(
  'writes window worker timings to the app log with Debug %s',
  async (debug) => {
    const file = appLogFile(await folder())
    const transport = electronLog.transports.file
    const before = {
      level: transport.level,
      resolvePathFn: transport.resolvePathFn,
      sync: transport.sync,
    }
    let clockNs = 0n
    let hrtime: { mockRestore(): void } | undefined
    const reader = startWindowReader('fictional-reader-log-test')
    const factory = vi.mocked(startWorker)
    factory.mockClear()
    const joined: Promise<unknown>[] = []
    const read = () => {
      const answer = reader.read({ kind: 'routes' })
      joined.push(Promise.allSettled([answer]))
      return answer
    }
    try {
      // Every read here is slow, so its timing lines are written (card 1353).
      hrtime = vi
        .spyOn(process.hrtime, 'bigint')
        .mockImplementation(() => (clockNs += BigInt(A_SLOW_WINDOW_READ_US) * 1_000n))
      transport.resolvePathFn = () => file
      transport.sync = true
      transport.level = 'info'
      setDebug(debug)
      const answer = read()
      const worker = factory.mock.results.at(-1)?.value
      if (worker === undefined) throw new Error('Missing fictional worker')
      expect(factory.mock.lastCall?.[0]?.env).toEqual(
        expect.objectContaining({ BROCREW_WINDOW_READ_TIMING: debug ? '1' : '0' }),
      )
      const timing = (id: number) => {
        worker.emit('message', { type: 'debug-window-read-timing', id, phase: 'start', atUs: 100 })
        worker.emit('message', {
          type: 'debug-window-read-timing',
          id,
          phase: 'end',
          atUs: 200,
          cpu: { user: 310_000, system: 70_000 },
          whole: {
            folds: 14,
            ms: 6120,
            top: [
              ['reconciliation', 'sess_fictional_a', 3812],
              ['routes', 'sess_fictional_b', 900],
            ],
          },
        })
      }
      const fail = (id: number) =>
        worker.emit('message', { type: 'failed', id, reason: 'worker-read-failed' })
      worker.emit('message', { type: 'ready' })
      await Promise.resolve()
      if (debug) timing(1)
      fail(1)
      await expect(answer).rejects.toMatchObject({ why: 'failed' })

      logInfo('test', 'reader log drained')
      await vi.waitFor(async () => expect(await text(file)).toContain('reader log drained'))
      const written = await text(file)
      if (debug) {
        // A read sent without its fold token says so (1514).
        expect(written).toMatch(/\(window-reader-timing\) enqueue.*kind: 'routes'.*token: false/)
        expect(written).toMatch(/\[debug\] \(window-reader-timing\) start.*workerId: 77.*atUs: 100/)
        expect(written).toMatch(/\[debug\] \(window-reader-timing\) end.*workerId: 77.*atUs: 200/)
        // How long the reader itself was at work, so a read that waited can be told (1484).
        expect(written).toMatch(/\) end.*cpuUserUs: 310000, cpuSystemUs: 70000/)
        // What the read folded whole, by kind, conversation and ms (1632).
        expect(written).toContain(
          "whole: { folds: 14, ms: 6120, top: [ 'reconciliation sess_fictional_a 3812 ms', 'routes sess_fictional_b 900 ms' ] }",
        )
        expect(written).toContain('(window-reader-timing) release')

        setDebug(false)
        const later = read()
        await Promise.resolve()
        timing(2)
        fail(2)
        await expect(later).rejects.toMatchObject({ why: 'failed' })
        expect(factory).toHaveBeenCalledTimes(1)
        logInfo('test', 'reader log drained after toggle')
        await vi.waitFor(async () =>
          expect(await text(file)).toContain('reader log drained after toggle'),
        )
        const timingLines = (contents: string) =>
          contents.split('\n').filter((line) => line.includes('(window-reader-timing)'))
        expect(timingLines(await text(file))).toEqual(timingLines(written))
      } else expect(written).not.toContain('window-reader-timing')
      expect(written).not.toContain('fictional-reader-log-test')
    } finally {
      try {
        factory.mock.results.at(-1)?.value?.emit('exit', 0)
        await Promise.all(joined)
        await reader.close()
      } finally {
        Object.assign(transport, before)
        hrtime?.mockRestore()
      }
    }
  },
)

it('writes a read’s timing lines only when it is slow, cancelled or failed, and busy lines at once', () => {
  const written: string[] = []
  const report = slowReadsOnly((phase, facts) => written.push(`${phase} ${String(facts['id'])}`))
  const read = (id: number, tookUs: number, cancelled = false) => {
    report('enqueue', { id, kind: 'routes', atUs: 1_000 })
    report('post', { id, kind: 'routes', atUs: 1_001 })
    if (cancelled) report('cancel', { id, kind: 'routes', atUs: 1_002 })
    report('release', { id, kind: 'routes', atUs: 1_000 + tookUs, outcome: 'read' })
  }
  read(1, A_SLOW_WINDOW_READ_US - 1)
  expect(written).toEqual([])
  read(2, A_SLOW_WINDOW_READ_US)
  expect(written).toEqual(['enqueue 2', 'post 2', 'release 2'])
  read(3, 10, true)
  expect(written.slice(3)).toEqual(['enqueue 3', 'post 3', 'cancel 3', 'release 3'])
  report('busy', { atUs: 5, owners: [] })
  expect(written.at(-1)).toBe('busy undefined')
  // A cancel is written at once: a hung worker may never release the read.
  report('enqueue', { id: 4, kind: 'routes', atUs: 1_000 })
  report('cancel', { id: 4, kind: 'routes', atUs: 1_001 })
  expect(written.slice(-2)).toEqual(['enqueue 4', 'cancel 4'])
  // A failed read empties the worker's kept folds, so even a quick one is written (1514).
  report('enqueue', { id: 5, kind: 'routes', atUs: 1_000 })
  report('release', { id: 5, kind: 'routes', atUs: 1_010, outcome: 'failed' })
  expect(written.slice(-2)).toEqual(['enqueue 5', 'release 5'])
})

it('says on a slow read whether the app was in sight, and asks for no quick one', () => {
  const written: unknown[] = []
  const quietFor = vi.fn(() => 'out-of-sight' as 'out-of-sight' | null)
  const report = slowReadsOnly((phase, facts) => written.push([phase, facts['app']]), quietFor)
  const read = (tookUs: number) => {
    report('enqueue', { id: 1, kind: 'routes', atUs: 1_000 })
    report('release', { id: 1, kind: 'routes', atUs: 1_000 + tookUs, outcome: 'read' })
  }
  read(A_SLOW_WINDOW_READ_US - 1)
  expect(quietFor).not.toHaveBeenCalled()
  read(5_000_000)
  expect(quietFor).toHaveBeenCalledExactlyOnceWith(5_000)
  quietFor.mockReturnValue(null)
  read(5_000_000)
  expect(written).toEqual([
    ['enqueue', undefined],
    ['release', 'out-of-sight'],
    ['enqueue', undefined],
    ['release', 'in-sight'],
  ])
})

it('keeps minute writer totals at info with Debug off', async () => {
  const file = appLogFile(await folder())
  openLog(file, { console: false })
  const writer = createDatabaseWriteLog()
  writer.record({ component: 'store.append', rows: 3, ms: 2 }, new Set(['events']))
  writer.stop()
  await vi.waitFor(async () => expect(await text(file)).toContain('committed writes'))
  expect(await text(file)).toContain('[info]')
  expect(await text(file)).toContain('store.append')
})

it.each([true, false])('colours live terminal warnings/errors only (TTY %s)', async (tty) => {
  const file = appLogFile(await folder())
  const child = run(
    `
    Object.defineProperty(process.stderr, 'isTTY', { value: process.argv[3] === 'true' })
    const logger = require(process.argv[1])
    logger.openLog(process.argv[2], { sync: true })
    console.warn('fictional terminal warning')
    console.error('fictional terminal error')
    logger.logWarn('test', 'fictional scoped warning')
    logger.logError('test', 'fictional scoped error')
  `,
    file,
    String(tty),
  )
  expect(child.status, child.stderr).toBe(0)
  if (tty) {
    expect(child.stderr).toContain('\u001b[31m')
    expect(child.stderr).toContain('\u001b[33m')
    expect(child.stderr).toContain('\u001b[0m')
  } else expect(child.stderr).not.toContain('\u001b[')
  for (const message of ['terminal warning', 'terminal error', 'scoped warning', 'scoped error']) {
    expect(child.stderr.split(`fictional ${message}`)).toHaveLength(2)
    expect((await text(file)).split(`fictional ${message}`)).toHaveLength(2)
  }
  expect(await text(file)).not.toContain('\u001b[')
})

it('rotates a full file to one older copy, so the two never pass twice the cap', async () => {
  const root = await folder()
  const file = join(root, 'logs', 'brocrew.log')
  // Sync credits each append before rotation; async scheduling is not covered here.
  openLog(file, { console: false, maxBytes: 2000, sync: true })
  for (let index = 0; index < 48; index++) logInfo('fill', `line ${index} ${'x'.repeat(20)}`)
  expect(await text(file)).toContain('line 47 ')
  const names = (await readdir(join(root, 'logs'))).sort()
  expect(names).toEqual(['brocrew.log', 'brocrew.old.log'])
  for (const name of names) expect((await stat(join(root, 'logs', name))).size).toBeLessThan(2400)
})

it('keeps 36 hours of a busy day with Debug on, even just after it rotates', async () => {
  // A busy 0.2.79 walk wrote 702 KB an hour with Debug on; each hour here is ten 70.2 KB lines.
  const root = await folder()
  const file = join(root, 'logs', 'brocrew.log')
  openLog(file, { debug: true, console: false, sync: true })
  const filler = 'x'.repeat(70_200)
  // The oldest line kept opens the older copy, or the file itself before the first rotation.
  const oldestHourKept = async () => {
    const handle = await open(join(root, 'logs', 'brocrew.old.log')).catch(() => open(file))
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(200), 0, 200, 0)
    await handle.close()
    return Number(/hour (\d+) /.exec(buffer.toString('utf8', 0, bytesRead))![1])
  }
  // The first rotation drops nothing; old hours go only from the second, so run past it.
  let shortest = Infinity
  for (let hour = 0; hour < 80; hour++) {
    for (let line = 0; line < 10; line++) logDebug('busy', `hour ${hour} ${filler}`)
    if (hour >= 36) shortest = Math.min(shortest, hour - (await oldestHourKept()))
  }
  expect(shortest).toBeGreaterThanOrEqual(36)
}, 60_000)

it('keeps the Debug mode choice in the data folder, and reads a missing or broken one as off', async () => {
  const root = await folder()
  expect(await readDebugChoice(root)).toBe(false)
  await saveDebugChoice(root, true)
  expect(await readDebugChoice(root)).toBe(true)
  await saveDebugChoice(root, false)
  expect(await readDebugChoice(root)).toBe(false)
  await rm(join(root, 'logging.json'))
  expect(await readDebugChoice(root)).toBe(false)
})

it('the standalone plugin service, with the logger bundled in, loads with Node alone', async () => {
  const out = join(await folder(), 'standalone.cjs')
  await buildPluginSupervisor(out)
  const loaded = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(out)})`], {
    encoding: 'utf8',
  })
  expect(loaded.status, loaded.stderr).toBe(0)
}, 60_000)
