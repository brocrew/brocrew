import Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { createSqliteRecoveryEvidence } from '../src/main/database/sqlite/evidence/recovery'
import { nodeFs } from '../src/main/recovery/files'
import { checkpointSpaceNeeded } from '../src/main/recovery/checkpoint-space'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function fixture(): { root: string; file: string; copy: string } {
  const root = mkdtempSync(join(tmpdir(), 'brobot2-recovery-composition-'))
  roots.push(root)
  const file = join(root, 'source.sqlite')
  const db = new Database(file)
  try {
    db.pragma('journal_mode = WAL')
    db.exec('CREATE TABLE __drizzle_migrations (hash TEXT, created_at INTEGER)')
    db.prepare('INSERT INTO __drizzle_migrations VALUES (?, ?)').run('a'.repeat(64), 1000)
  } finally {
    db.close()
  }
  return { root, file, copy: join(root, 'copy.gz') }
}

it('uses its private filesystem for migration facts and lineage in original read order', async () => {
  const { root, file } = fixture()
  const stat = vi.fn(nodeFs.stat)
  const sql = 'CREATE TABLE recorded (id TEXT);\n'
  const readFile = vi.fn(async (path: string) => {
    if (path === join(root, 'meta', '_journal.json'))
      return JSON.stringify({ entries: [{ when: 1000, tag: 'm1' }] })
    if (path === join(root, 'm1.sql')) return sql
    throw new Error(`unexpected migration file ${path}`)
  })
  const evidence = createSqliteRecoveryEvidence({
    fs: { ...nodeFs, stat, readFile }, verifyCopy: async () => ({ kind: 'ok' }),
  })
  expect(await evidence.migrationsOf(file, { userData: root })).toEqual({
    kind: 'recorded', migrations: [{ hash: 'a'.repeat(64), createdAt: 1000 }],
  })
  expect(stat.mock.calls).toEqual([[file]])
  expect(await evidence.buildLineage(root)).toEqual([{
    hash: createHash('sha256').update(sql).digest('hex'),
    createdAt: 1000,
    recordedAs: [
      createHash('sha256').update(sql).digest('hex'),
      createHash('sha256').update(sql.replace(/\n/g, '\r\n')).digest('hex'),
    ],
  }])
  expect(readFile.mock.calls).toEqual([
    [join(root, 'meta', '_journal.json')], [join(root, 'm1.sql')],
  ])
})

it('binds verification to the current worker and checks free space only when copy begins', async () => {
  const { root, file, copy } = fixture()
  const verifyCopy = vi.fn(async () => ({ kind: 'ok' as const }))
  const freeBytes = vi.fn(() => 1_000_000_000)
  const evidence = createSqliteRecoveryEvidence({ verifyCopy, freeBytes })
  const plan = await evidence.prepareDatabaseSnapshot(file, { userData: root, verifySource: true })
  expect(verifyCopy).not.toHaveBeenCalled()
  expect(freeBytes).not.toHaveBeenCalled()
  const result = await plan.copyTo(copy)
  expect(verifyCopy.mock.calls).toEqual([[file, true]])
  expect(freeBytes.mock.calls).toEqual([[root]])
  expect(result.bytes).toBe(plan.bytes)
  expect(result.migrations).toEqual([{ hash: 'a'.repeat(64), createdAt: 1000 }])
  expect([...readFileSync(file).subarray(18, 20)]).toEqual([2, 2])
})

it('keeps source damage non-retryable and outside the journal cleanup scope', async () => {
  const { root, file, copy } = fixture()
  const freeBytes = vi.fn(() => 1_000_000_000)
  const evidence = createSqliteRecoveryEvidence({
    verifyCopy: async () => ({ kind: 'damaged', check: 'broken page' }), freeBytes,
  })
  const plan = await evidence.prepareDatabaseSnapshot(file, { userData: root, verifySource: true })
  await expect(plan.copyTo(copy)).rejects.toMatchObject({
    name: 'CheckpointFailed', canRetry: false,
    message: "The live database did not pass SQLite's own check (broken page).",
  })
  expect(freeBytes).not.toHaveBeenCalled()
  expect(existsSync(copy)).toBe(false)
  expect([...readFileSync(file).subarray(18, 20)]).toEqual([2, 2])
})

it('preserves unverified capture and the original retryable free-space failure', async () => {
  const { root, file, copy } = fixture()
  const verifyCopy = vi.fn(async () => { throw new Error('this capture never verifies') })
  const evidence = createSqliteRecoveryEvidence({ verifyCopy, freeBytes: () => 0 })
  const plan = await evidence.prepareDatabaseSnapshot(file, { userData: root, verifySource: false })
  await expect(plan.copyTo(copy)).rejects.toMatchObject({
    name: 'CheckpointNoRoom', canRetry: true,
    needed: checkpointSpaceNeeded(plan.bytes), free: 0,
  })
  expect(verifyCopy).not.toHaveBeenCalled()
  expect(existsSync(copy)).toBe(false)
  expect([...readFileSync(file).subarray(18, 20)]).toEqual([2, 2])
})
