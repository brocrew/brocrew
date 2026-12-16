import Database from 'better-sqlite3'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../src/main/db/migrate'
import { openDatabase } from '../src/main/db/connection'
import {
  prepareDatabaseSnapshot,
  switchLiveJournal,
  type SwitchLiveJournal,
} from '../src/main/database/sqlite/evidence/recovery'
import { verifyInAWorker } from '../src/main/recovery/copy-check'
import { createRecoveryWindowLifetime } from '../src/main/recovery-window-lifetime'
import { bundleAWorker } from './helpers/bundle-a-worker'

const opened = vi.hoisted(() => ({ windows: 0 }))
vi.mock('electron', () => ({
  app: { relaunch: vi.fn() },
  BrowserWindow: class {},
  shell: { showItemInFolder: vi.fn(), openExternal: vi.fn() },
}))
vi.mock('../src/main/app-ipc', () => ({ ipcMain: {} }))
vi.mock('../src/main/recovery-window', () => ({
  openRecoveryWindow: () => {
    opened.windows += 1
    return {}
  },
  registerRecoveryIpc: vi.fn(),
  tellTheWindow: vi.fn(),
}))
vi.mock('../src/main/recovery/window-calls', () => ({
  createRecoveryCalls: () => ({ settle: vi.fn(), close: vi.fn(), progress: vi.fn() }),
}))

const migrations = fileURLToPath(new URL('../src/main/db/migrations', import.meta.url))

/**
 * Card 1234: on an upgrade, the copy made before the migrations switched the live database's
 * journal on the main thread. On a cold disk that write held the main thread for about 11 s, so the
 * startup window could not draw. The switch now runs where it is handed, a worker at startup, and
 * the window says the copy is under way as soon as it starts.
 */
describe('an upgrade copy says so from its start', () => {
  let folder: string
  let bundle: string
  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), 'fictional-upgrade-copy-'))
    bundle = await bundleAWorker('src/main/recovery-verify.worker.ts', folder, 'verify.cjs')
  }, 120_000)
  afterAll(() => rmSync(folder, { recursive: true, force: true }))
  beforeEach(() => {
    opened.windows = 0
  })

  /** A closed workspace database in WAL mode, as the app leaves it. */
  const aWalDatabase = (): string => {
    const file = join(mkdtempSync(join(folder, 'db-')), 'brobot2.sqlite')
    const db = openDatabase(file)
    applyMigrations(db, migrations)
    db.close()
    return file
  }
  const modeOf = (file: string): string => {
    const db = new Database(file, { readonly: true, fileMustExist: true })
    try {
      return String(db.pragma('journal_mode', { simple: true }))
    } finally {
      db.close()
    }
  }

  it('the copy opens the live file only through the switch it is given, and switches it back', async () => {
    const file = aWalDatabase()
    expect(modeOf(file)).toBe('wal')
    const asked: string[] = []
    const liveJournal: SwitchLiveJournal = (at, mode) => {
      asked.push(mode)
      return Promise.resolve(switchLiveJournal(at, mode))
    }
    const plan = await prepareDatabaseSnapshot(file, {
      userData: folder,
      freeBytes: () => Number.MAX_SAFE_INTEGER,
      liveJournal,
    })
    const copied = await plan.copyTo(join(folder, `copy-${String(Date.now())}.gz`))
    // The first read is made on a normal handle too, so it can roll back what a kill left.
    expect(asked).toEqual(['read', 'delete', 'wal'])
    expect(copied.migrations.length).toBeGreaterThan(0)
    expect(modeOf(file)).toBe('wal')
  })

  /** A process killed inside a write transaction leaves a hot rollback journal, as a hard kill does. */
  const killedMidWrite = (file: string): void => {
    const script = join(folder, 'killed-mid-write.cjs')
    writeFileSync(
      script,
      `const Database = require(process.argv[2])
      const db = new Database(process.argv[3])
      db.pragma('journal_mode = DELETE')
      db.exec('CREATE TABLE fictional_filler (x TEXT)')
      const add = db.prepare('INSERT INTO fictional_filler VALUES (?)')
      db.transaction(() => {
        for (let n = 0; n < 4000; n++) add.run('filler '.repeat(40))
      })()
      db.pragma('cache_size = 2')
      db.exec('BEGIN')
      db.exec("UPDATE fictional_filler SET x = x || 'changed'")
      process.kill(process.pid, 'SIGKILL')`,
    )
    const sqlite = createRequire(import.meta.url).resolve('better-sqlite3')
    spawnSync(process.execPath, [script, sqlite, file])
  }

  it('a hot journal a hard kill left is rolled back, and the copy is made', async () => {
    const file = aWalDatabase()
    killedMidWrite(file)
    expect(statSync(`${file}-journal`).size).toBeGreaterThan(0)
    const plan = await prepareDatabaseSnapshot(file, {
      userData: folder,
      freeBytes: () => Number.MAX_SAFE_INTEGER,
      liveJournal: (at, mode) => Promise.resolve(switchLiveJournal(at, mode)),
    })
    const copied = await plan.copyTo(join(folder, `copy-hot-${String(Date.now())}.gz`))
    expect(copied.migrations.length).toBeGreaterThan(0)
    expect(existsSync(`${file}-journal`)).toBe(false)
  })

  it('a switch back that the worker cannot make, as after a quit, is made on this thread', async () => {
    const file = aWalDatabase()
    const liveJournal: SwitchLiveJournal = (at, mode) =>
      Promise.resolve(
        mode === 'wal'
          ? {
              kind: 'failed',
              message: 'the journal switch was ended, as BroCrew is closing',
              closing: true,
            }
          : switchLiveJournal(at, mode),
      )
    const plan = await prepareDatabaseSnapshot(file, {
      userData: folder,
      freeBytes: () => Number.MAX_SAFE_INTEGER,
      liveJournal,
    })
    await plan.copyTo(join(folder, `copy-back-${String(Date.now())}.gz`))
    expect(modeOf(file)).toBe('wal')
  })

  it('the worker switches the live journal and answers its migrations', async () => {
    const file = aWalDatabase()
    const worker = verifyInAWorker((request) => new Worker(bundle, { workerData: request }))
    const toDelete = await worker.switchLiveJournal(file, 'delete')
    expect(toDelete).toMatchObject({ kind: 'set', mode: 'delete' })
    expect(toDelete.kind === 'set' && toDelete.migrations?.kind).toBe('recorded')
    expect(modeOf(file)).toBe('delete')
    await expect(worker.switchLiveJournal(file, 'wal')).resolves.toMatchObject({ kind: 'set' })
    expect(modeOf(file)).toBe('wal')
    await worker.stop()
  })

  it('a switch asked after a quit is not started, and says so', async () => {
    const worker = verifyInAWorker((request) => new Worker(bundle, { workerData: request }))
    await worker.stop()
    await expect(worker.switchLiveJournal(aWalDatabase(), 'delete')).resolves.toEqual({
      kind: 'failed',
      message: 'the journal switch was not started, as BroCrew is closing',
      closing: true,
    })
  })

  it('a switch a quit ends while it runs says it was ended by the quit', async () => {
    const worker = verifyInAWorker(
      () =>
        new Worker(
          "require('node:worker_threads').parentPort.on('message', () => process.exit(0))",
          {
            eval: true,
          },
        ),
    )
    const pending = worker.switchLiveJournal(aWalDatabase(), 'read')
    await worker.stop()
    await expect(pending).resolves.toEqual({
      kind: 'failed',
      message: 'the journal switch was ended, as BroCrew is closing',
      closing: true,
    })
  })

  /** What a switch back that fails for its own reasons, not a quit's, is answered with. */
  const walSwitchFailsBy = (how: 'start' | 'exit' | 'answer'): SwitchLiveJournal => {
    if (how === 'answer')
      return (at, mode) =>
        Promise.resolve(
          mode === 'wal'
            ? { kind: 'failed', message: 'the journal switch stopped: the disk refused it' }
            : switchLiveJournal(at, mode),
        )
    const worker = verifyInAWorker((request) => {
      if (request.liveJournal !== 'wal') return new Worker(bundle, { workerData: request })
      if (how === 'start') throw new Error('no worker could be made')
      return new Worker('process.exit(0)', { eval: true })
    })
    return worker.switchLiveJournal
  }

  it.each([
    ['could not start', 'start', /could not start/],
    ['ended without an answer', 'exit', /ended without an answer/],
    ['answered that it failed', 'answer', /the disk refused it/],
  ] as const)(
    'a switch back the worker %s on its own is not retried on this thread',
    async (_name, how, said) => {
      const file = aWalDatabase()
      const plan = await prepareDatabaseSnapshot(file, {
        userData: folder,
        freeBytes: () => Number.MAX_SAFE_INTEGER,
        liveJournal: walSwitchFailsBy(how),
      })
      await expect(
        plan.copyTo(join(folder, `copy-own-${how}-${String(Date.now())}.gz`)),
      ).rejects.toThrow(said)
      // The write was not repeated on the main thread: the file is as the copy left it.
      expect(modeOf(file)).toBe('delete')
    },
  )

  it('a switch back a quit stopped is made on this thread, with the real worker', async () => {
    const file = aWalDatabase()
    const worker = verifyInAWorker((request) => new Worker(bundle, { workerData: request }))
    const plan = await prepareDatabaseSnapshot(file, {
      userData: folder,
      freeBytes: () => Number.MAX_SAFE_INTEGER,
      liveJournal: async (at, mode) => {
        if (mode === 'wal') await worker.stop()
        return worker.switchLiveJournal(at, mode)
      },
    })
    await plan.copyTo(join(folder, `copy-quit-${String(Date.now())}.gz`))
    expect(modeOf(file)).toBe('wal')
  })

  /** A startup window lifetime on a fake clock, for one case. */
  const onAFakeClock = (
    steps: (lifetime: ReturnType<typeof createRecoveryWindowLifetime>) => void,
  ): void => {
    vi.useFakeTimers()
    try {
      steps(
        createRecoveryWindowLifetime({
          hidden: () => false,
          actions: () => ({}) as never,
          endProcess: () => {},
        }),
      )
    } finally {
      vi.useRealTimers()
    }
  }

  it('the window opens as soon as the copy starts, with no wait', () =>
    onAFakeClock((lifetime) => {
      lifetime.sayWorkingIfItTakesLong('check')
      expect(opened.windows).toBe(0)
      lifetime.sayWorkingIfItTakesLong('checkpoint')
      expect(opened.windows).toBe(1)
      vi.advanceTimersByTime(5_000)
      expect(opened.windows).toBe(1)
    }))

  it('a quick check still waits before it opens a window', () =>
    onAFakeClock((lifetime) => {
      lifetime.sayWorkingIfItTakesLong('check')
      lifetime.stopCheckingTheData()
      vi.advanceTimersByTime(5_000)
      expect(opened.windows).toBe(0)
    }))
})
