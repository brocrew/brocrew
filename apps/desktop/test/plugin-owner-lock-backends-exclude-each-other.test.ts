import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PluginFence } from '../src/main/plugins/state/fence'
import SupervisorDatabase from '../src/main/plugins/supervisor/sqlite-adapter'
import { bundleAWorker } from './helpers/bundle-a-worker'

// The app holds the plugin owner lock through PluginFence (better-sqlite3); the standalone
// supervisor holds the same file through its node:sqlite adapter, in another process. Either owner
// must keep the other out, or two owners could change plugin state at once. SQLite's file locks
// never conflict inside one process, so the supervisor's side runs in a child, as it does in the app.
describe('the plugin owner lock: both SQLite backends exclude each other', () => {
  let dir: string
  let child: string
  let lock: string
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'fictional-owner-lock-'))
    child = await bundleAWorker('test/fixtures/owner-lock-supervisor.child.ts', dir, 'owner.cjs')
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  let n = 0
  const aLock = (): string => (lock = join(dir, `owner-lock-${String(++n)}.sqlite`))
  const supervisorTries = (): string =>
    execFileSync(process.execPath, [child, lock, 'try'], { encoding: 'utf8' }).trim()

  it('a supervisor holding the lock keeps the app fence out with busy', async () => {
    aLock()
    const holder = spawn(process.execPath, [child, lock, 'hold'], {
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    const exited = new Promise<number | null>((resolve) => holder.once('exit', resolve))
    let fence: PluginFence | undefined
    try {
      await new Promise<void>((resolve, reject) => {
        holder.stdout.once('data', (data: Buffer) =>
          data.toString().trim() === 'held' ? resolve() : reject(new Error(data.toString())),
        )
        void exited.then((code) => reject(new Error(`the supervisor side exited ${String(code)}`)))
      })
      fence = PluginFence.acquire(lock)
      expect(() => fence!.sync({}, () => true)).toThrow(expect.objectContaining({ code: 'busy' }))
      holder.stdin.write('release\n')
      // A clean release, not the OS freeing the lock after a failed ROLLBACK or close.
      expect(await exited).toBe(0)
      expect(fence.sync({}, () => true)).toBe(true)
    } finally {
      fence?.release()
      if (holder.exitCode === null) holder.kill()
    }
  })

  it('the app fence holding the lock keeps a supervisor out with SQLITE_BUSY', () => {
    aLock()
    const fence = PluginFence.acquire(lock)
    try {
      expect(fence.sync({}, supervisorTries)).toBe('SQLITE_BUSY')
      expect(supervisorTries()).toBe('took')
    } finally {
      fence.release()
    }
  })

  it('the supervisor leaves the lock in rollback-journal mode, never WAL', () => {
    aLock()
    new SupervisorDatabase(lock).close()
    const db = new Database(lock, { timeout: 0, fileMustExist: true })
    try {
      expect(db.pragma('journal_mode', { simple: true })).toBe('delete')
    } finally {
      db.close()
    }
  })
})
