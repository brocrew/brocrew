import Database from 'better-sqlite3'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { checkTheCopy, migrationsOf } from '../src/main/database/evidence'

const roots: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function file(): string {
  const root = mkdtempSync(join(tmpdir(), 'brobot2-db-facts-'))
  roots.push(root)
  return join(root, 'copy.sqlite')
}

function recorded(path: string): void {
  const db = new Database(path)
  try {
    db.exec('CREATE TABLE __drizzle_migrations (hash TEXT, created_at INTEGER)')
    db.prepare('INSERT INTO __drizzle_migrations VALUES (?, ?)').run('a'.repeat(64), 1000)
  } finally {
    db.close()
  }
}

it('retains absent, empty and unreadable distinctions without creating a missing file', async () => {
  const path = file()
  expect(await migrationsOf(path)).toEqual({ kind: 'absent' })
  writeFileSync(path, '')
  expect(await migrationsOf(path)).toEqual({ kind: 'empty' })
  writeFileSync(path, 'not a database')
  expect(await migrationsOf(path)).toEqual({
    kind: 'unreadable', detail: 'it is too short to be a database',
  })
})

it('materializes the same migration record as the existing reader without changing it', async () => {
  const path = file()
  recorded(path)
  const bytes = readFileSync(path)
  expect(await migrationsOf(path)).toEqual({
    kind: 'recorded', migrations: [{ hash: 'a'.repeat(64), createdAt: 1000 }],
  })
  expect(readFileSync(path)).toEqual(bytes)
})

it('keeps malformed migration records unreadable rather than guessing their lineage', async () => {
  const path = file()
  recorded(path)
  const db = new Database(path)
  db.prepare('INSERT INTO __drizzle_migrations VALUES (?, ?)').run('b'.repeat(64), 1000)
  db.close()
  expect(await migrationsOf(path)).toEqual({
    kind: 'unreadable', detail: 'its migration record lists two migrations at the same time',
  })
})

it('acknowledges a successful copy check after closing it and making it one file', async () => {
  const path = file()
  recorded(path)
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.close()
  const closed = vi.spyOn(Database.prototype, 'close')
  expect(await checkTheCopy(path)).toEqual({ kind: 'ok' })
  expect(closed).toHaveBeenCalledTimes(1)
  expect([...readFileSync(path).subarray(18, 20)]).toEqual([1, 1])
  expect(readdirSync(join(path, '..'))).toEqual(['copy.sqlite'])
})

it('preserves damaged versus failed results and closes before either acknowledgement', async () => {
  const path = file()
  expect(await checkTheCopy(path)).toEqual({
    kind: 'failed', message: expect.any(String),
  })
  recorded(path)
  const pragma = Database.prototype.pragma
  vi.spyOn(Database.prototype, 'pragma').mockImplementation(function (this: Database.Database, sql, options) {
    if (sql === 'integrity_check') throw new Error('broken page')
    return pragma.call(this, sql, options)
  })
  const closed = vi.spyOn(Database.prototype, 'close')
  expect(await checkTheCopy(path)).toEqual({ kind: 'damaged', check: 'broken page' })
  expect(closed).toHaveBeenCalledTimes(1)
})

it('keeps readonly verification from changing journal mode', async () => {
  const path = file()
  recorded(path)
  const bytes = readFileSync(path)
  const pragma = vi.spyOn(Database.prototype, 'pragma')
  expect(await checkTheCopy(path, 0, true)).toEqual({ kind: 'ok' })
  expect(pragma).toHaveBeenCalledWith('integrity_check', { simple: true })
  expect(pragma).not.toHaveBeenCalledWith('journal_mode = DELETE', { simple: true })
  expect(readFileSync(path)).toEqual(bytes)
})
