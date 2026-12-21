import Database from 'better-sqlite3'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { openWorkerReader } from '../src/main/db/connection'

const writers: Database.Database[] = []

/** A database its writer keeps open, as the app's own writer does while workers read. */
function aDatabase(journal: 'wal' | 'delete'): string {
  const file = join(mkdtempSync(join(tmpdir(), 'fictional-worker-reader-')), 'records.sqlite')
  const writer = new Database(file)
  writer.pragma(`journal_mode = ${journal}`)
  writer.exec('CREATE TABLE fictional (x)')
  writers.push(writer)
  return file
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const writer of writers.splice(0)) writer.close()
})

it('opens a query-only reader with a small cache and runs the rest of its set-up', () => {
  const db = openWorkerReader(
    aDatabase('wal'),
    'work-search',
    () => new Error('fictional: not WAL'),
    (reader) => reader.function('fictional_one', () => 1),
  )
  try {
    expect(db.readonly).toBe(true)
    expect(db.pragma('query_only', { simple: true })).toBe(1)
    expect(db.pragma('cache_size', { simple: true })).toBe(-4096)
    expect(db.prepare('SELECT fictional_one() AS one').get()).toEqual({ one: 1 })
  } finally {
    db.close()
  }
})

it.each([
  ['a file not in WAL mode', 'delete', () => {}],
  [
    'a set-up that throws',
    'wal',
    () => {
      throw new Error('fictional: set-up failed')
    },
  ],
] as const)('closes its connection and throws the caller’s error for %s', (_, journal, more) => {
  const close = vi.spyOn(Database.prototype, 'close')
  const failed = new Error('fictional: not WAL')
  expect(() => openWorkerReader(aDatabase(journal), 'work-search', () => failed, more)).toThrow(
    journal === 'delete' ? failed : 'fictional: set-up failed',
  )
  expect(close).toHaveBeenCalledTimes(1)
})
