import Database from 'better-sqlite3'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { WorkspaceMaintenance } from '../src/main/database/lifecycle'
import {
  inspectCompaction,
  writeCompactedWorkspace,
} from '../src/main/database/sqlite/lifecycle/workspace-compaction'
import { closeDatabase } from '../src/main/database/sqlite/lifecycle/close-database'

const maintenance: WorkspaceMaintenance = { inspectCompaction, writeCompactedWorkspace }
const roots: string[] = []
const connections: Database.Database[] = []

afterEach(() => {
  for (const db of connections.splice(0).reverse()) if (db.open) db.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'fictional-d6-maintenance-'))
  roots.push(root)
  const file = join(root, 'workspace.sqlite')
  const writer = new Database(file, { timeout: 0 })
  connections.push(writer)
  writer.pragma('auto_vacuum = INCREMENTAL')
  writer.pragma('journal_mode = WAL')
  writer.pragma('wal_autocheckpoint = 0')
  writer.exec('CREATE TABLE kept(id INTEGER PRIMARY KEY, body BLOB)')
  const insert = writer.prepare('INSERT INTO kept VALUES (?, zeroblob(65536))')
  writer.transaction(() => {
    for (let id = 0; id < 16; id++) insert.run(id)
  })()
  writer.prepare('DELETE FROM kept WHERE id >= 2').run()
  writer.pragma('wal_checkpoint(TRUNCATE)')
  return { file, writer, output: join(root, 'compacted.sqlite') }
}

it('inspects a missing workspace without creating it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'fictional-d6-missing-'))
  roots.push(root)
  const file = join(root, 'missing.sqlite')
  await expect(maintenance.inspectCompaction(file)).resolves.toBeNull()
  expect(existsSync(file)).toBe(false)
})

it('returns existing compaction facts without changing the source or creating output', async () => {
  const { file, writer, output } = fixture()
  writer.close()
  const before = readFileSync(file)
  const facts = await maintenance.inspectCompaction(file)
  expect(facts).not.toBeNull()
  expect(facts!.eligible).toBe(true)
  expect(facts!.bytes).toBeGreaterThan(facts!.keptBytes * 2)
  expect(facts!.neededBytes).toBe(Math.ceil(facts!.keptBytes * 1.1) + 64 * 1024 * 1024)
  expect(readFileSync(file)).toEqual(before)
  expect(existsSync(output)).toBe(false)
})

it('completes a compacted output with the existing rows and incremental mode', async () => {
  const { file, writer, output } = fixture()
  const expected = writer.prepare('SELECT id, length(body) AS bytes FROM kept ORDER BY id').all()
  writer.close()
  await maintenance.writeCompactedWorkspace(file, output)
  for (const path of [file, output]) {
    const read = new Database(path, { readonly: true, fileMustExist: true, timeout: 0 })
    connections.push(read)
    expect(read.prepare('SELECT id, length(body) AS bytes FROM kept ORDER BY id').all()).toEqual(
      expected,
    )
    if (path === output) expect(read.pragma('auto_vacuum', { simple: true })).toBe(2)
  }
  await expect(maintenance.inspectCompaction(output)).resolves.toMatchObject({ eligible: false })
})

it('rejects a pinned WAL without installing output or losing the original rows', async () => {
  const { file, writer, output } = fixture()
  const reader = new Database(file, { readonly: true, fileMustExist: true, timeout: 0 })
  connections.push(reader)
  reader.exec('BEGIN')
  reader.prepare('SELECT count(*) FROM kept').get()
  writer.prepare('INSERT INTO kept VALUES (20, zeroblob(100))').run()
  await expect(maintenance.writeCompactedWorkspace(file, output)).rejects.toThrow()
  expect(writer.prepare('SELECT id FROM kept ORDER BY id').all()).toEqual([
    { id: 0 },
    { id: 1 },
    { id: 20 },
  ])
  expect(existsSync(output)).toBe(false)
  reader.exec('ROLLBACK')
  reader.close()
  writer.close()
  await expect(maintenance.writeCompactedWorkspace(file, output)).resolves.toBeUndefined()
})

it('keeps the final writer open after an incomplete checkpoint and closes after reader release', () => {
  const { file, writer } = fixture()
  const reader = new Database(file, { readonly: true, fileMustExist: true, timeout: 0 })
  connections.push(reader)
  reader.exec('BEGIN')
  reader.prepare('SELECT count(*) FROM kept').get()
  writer.prepare('INSERT INTO kept VALUES (20, zeroblob(100))').run()
  expect(() => closeDatabase(writer)).toThrow('Database checkpoint did not finish')
  expect(writer.open).toBe(true)
  reader.exec('ROLLBACK')
  reader.close()
  closeDatabase(writer)
  expect(writer.open).toBe(false)
  const reopened = new Database(file, { readonly: true, fileMustExist: true, timeout: 0 })
  connections.push(reopened)
  expect(reopened.prepare('SELECT id FROM kept ORDER BY id').all()).toEqual([
    { id: 0 },
    { id: 1 },
    { id: 20 },
  ])
})
