import Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, expect, it, vi } from 'vitest'
import { prepareDatabaseSnapshot } from '../src/main/database/sqlite/evidence/database-facts'
import { nodeFs, type RecoveryFs } from '../src/main/recovery/files'

const roots: string[] = []
const migrations = [{ hash: 'a'.repeat(64), createdAt: 1000 }]
afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function fixture(): { file: string; target: string } {
  const root = mkdtempSync(join(tmpdir(), 'brobot2-db-snapshot-'))
  roots.push(root)
  const file = join(root, 'source.sqlite')
  const db = new Database(file)
  try {
    db.pragma('journal_mode = WAL')
    db.exec('CREATE TABLE __drizzle_migrations (hash TEXT, created_at INTEGER)')
    db.prepare('INSERT INTO __drizzle_migrations VALUES (?, ?)').run(migrations[0]!.hash, 1000)
  } finally {
    db.close()
  }
  return { file, target: join(root, 'copy.gz') }
}

function journalSteps(steps: string[]): void {
  const pragma = Database.prototype.pragma
  vi.spyOn(Database.prototype, 'pragma').mockImplementation(function (this: Database.Database, sql, options) {
    if (sql === 'journal_mode = DELETE') steps.push('delete')
    if (sql === 'journal_mode = WAL') steps.push('wal')
    return pragma.call(this, sql, options)
  })
}

it('closes metadata capture, then verifies, changes mode, checks space, compresses and restores WAL', async () => {
  const { file, target } = fixture()
  const steps: string[] = []
  const fs: RecoveryFs = {
    ...nodeFs,
    open(path, flags, mode) {
      if (path === file) steps.push('gzip')
      return nodeFs.open(path, flags, mode)
    },
  }
  journalSteps(steps)
  const closed = vi.spyOn(Database.prototype, 'close')
  const plan = await prepareDatabaseSnapshot(file, {
    fs,
    expectedMigrations: migrations,
    verifySource: async () => { steps.push('verify') },
    beforeWrite: () => { steps.push('space') },
  })
  expect(closed).toHaveBeenCalledTimes(1)
  const result = await plan.copyTo(target)
  expect(steps).toEqual(['verify', 'delete', 'space', 'gzip', 'wal'])
  expect(closed).toHaveBeenCalledTimes(3)
  const plain = gunzipSync(readFileSync(target))
  expect([...plain.subarray(18, 20)]).toEqual([1, 1])
  expect(result).toEqual({
    bytes: plan.bytes,
    sha256: createHash('sha256').update(plain).digest('hex'),
    migrations,
  })
  expect(plain.length).toBe(plan.bytes)
  expect([...readFileSync(file).subarray(18, 20)]).toEqual([2, 2])
})

it('does not enter journal cleanup when source verification fails before the existing try', async () => {
  const { file, target } = fixture()
  const steps: string[] = []
  journalSteps(steps)
  const plan = await prepareDatabaseSnapshot(file, {
    verifySource: async () => { throw new Error('source verification failed') },
    beforeWrite: () => { steps.push('space') },
  })
  await expect(plan.copyTo(target)).rejects.toThrow('source verification failed')
  expect(steps).toEqual([])
  expect(existsSync(target)).toBe(false)
  expect([...readFileSync(file).subarray(18, 20)]).toEqual([2, 2])
})

it('restores WAL before rejecting a free-space failure without starting compression', async () => {
  const { file, target } = fixture()
  const steps: string[] = []
  journalSteps(steps)
  const plan = await prepareDatabaseSnapshot(file, {
    beforeWrite: () => { throw new Error('no room for a copy') },
  })
  await expect(plan.copyTo(target)).rejects.toThrow('no room for a copy')
  expect(steps).toEqual(['delete', 'wal'])
  expect(existsSync(target)).toBe(false)
  expect([...readFileSync(file).subarray(18, 20)]).toEqual([2, 2])
})

it('rejects changed lineage before writing, but restores WAL within the existing cleanup scope', async () => {
  const { file, target } = fixture()
  const steps: string[] = []
  journalSteps(steps)
  const plan = await prepareDatabaseSnapshot(file, {
    expectedMigrations: [{ hash: 'b'.repeat(64), createdAt: 1000 }],
    beforeWrite: () => { steps.push('space') },
  })
  await expect(plan.copyTo(target)).rejects.toThrow('does not record the migrations admitted at startup')
  expect(steps).toEqual(['delete', 'wal'])
  expect(existsSync(target)).toBe(false)
})

it('honors cancellation before verification without opening a writer or changing mode', async () => {
  const { file, target } = fixture()
  const controller = new AbortController()
  const steps: string[] = []
  journalSteps(steps)
  const plan = await prepareDatabaseSnapshot(file, {
    signal: controller.signal,
    verifySource: async () => { steps.push('verify') },
    beforeWrite: () => { steps.push('space') },
  })
  controller.abort(new Error('copy cancelled'))
  await expect(plan.copyTo(target)).rejects.toThrow('copy cancelled')
  expect(steps).toEqual([])
  expect(existsSync(target)).toBe(false)
})

it('closes a failed compression input before restoring WAL and rejecting the copy', async () => {
  const { file, target } = fixture()
  const steps: string[] = []
  journalSteps(steps)
  const fs: RecoveryFs = {
    ...nodeFs,
    async open(path, flags, mode) {
      if (path === target) throw new Error('cannot create compressed copy')
      const handle = await nodeFs.open(path, flags, mode)
      return {
        ...handle,
        async close() {
          await handle.close()
          if (path === file) steps.push('input closed')
        },
      }
    },
  }
  const plan = await prepareDatabaseSnapshot(file, { fs, beforeWrite: () => undefined })
  await expect(plan.copyTo(target)).rejects.toThrow('cannot create compressed copy')
  expect(steps).toEqual(['delete', 'input closed', 'wal'])
  expect(existsSync(target)).toBe(false)
})
