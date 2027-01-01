import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import type { WindowReadQuery } from '../src/main/database/window-read-protocol'
import { openDatabase, type AppDatabase, type AppStatement } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { prepareQuestionsRaised } from '../src/main/db/session-store-parts/questions-raised-read'
import { WORKER_KEEPS_ITS_HINT } from '../src/main/db/optional-indexes'
import { registeringOnce } from '../src/main/db/statements'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import { adoptOwnerWithChild } from './helpers/adopt-owner-with-child'

/**
 * Card 1648: each window read makes a store of its own. Its statements were compiled again every
 * time, and the dropped ones kept over a gigabyte of native memory while reads followed each other.
 */

const cleanup: (() => void)[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const close of cleanup.splice(0).reverse()) close()
})

function world() {
  const folder = mkdtempSync(join(tmpdir(), 'kept-statements-'))
  const file = join(folder, 'fictional.sqlite')
  const db = openDatabase(file)
  cleanup.push(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })
  applyMigrations(db, join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations'))
  const store = createSessionStore(db)
  for (const id of ['alpha', 'beta']) adoptOwnerWithChild(store, id, folder, id)
  const reader = () => {
    const engine = new WindowReadEngine(file)
    cleanup.push(() => engine.close())
    return engine
  }
  return { folder, db, store, reader }
}

const connectionOf = (engine: WindowReadEngine): AppDatabase =>
  (engine as unknown as { db: AppDatabase }).db

const statementOf = (engine: WindowReadEngine, sql: string): AppStatement =>
  (engine as unknown as { statementOf(sql: string): AppStatement }).statementOf(sql)

/** An answer without the names one reader gives its own readings. */
const withoutTokens = (answer: unknown): unknown =>
  JSON.parse(
    JSON.stringify(answer, (key, value: unknown) =>
      key === 'cacheToken' || key === 'snapshot' ? undefined : value,
    ),
  )

const EVERY_READ: readonly WindowReadQuery[] = [
  { kind: 'listing' },
  { kind: 'routes' },
  { kind: 'incidents' },
]

it('compiles and registers nothing again for reads it has made before', () => {
  const engine = world().reader()
  for (const query of EVERY_READ) engine.read(query)
  const connection = connectionOf(engine)
  const compiled: string[] = []
  const prepare = connection.prepare.bind(connection) as (sql: string) => AppStatement
  vi.spyOn(connection, 'prepare').mockImplementation(((sql: string) => {
    compiled.push(sql)
    return prepare(sql)
  }) as AppDatabase['prepare'])
  const registered = vi.spyOn(connection, 'function')

  for (let round = 0; round < 5; round++) for (const query of EVERY_READ) engine.read(query)

  // The read's own first statement, which pins its snapshot, is the only one compiled for each.
  expect(new Set(compiled)).toEqual(
    new Set(["SELECT rootpage FROM sqlite_schema WHERE name = 'events'"]),
  )
  expect(registered).not.toHaveBeenCalled()
})

it('answers as a reader that has read nothing does, also after a write', () => {
  const w = world()
  const engine = w.reader()
  for (const query of EVERY_READ) engine.read(query)
  adoptOwnerWithChild(w.store, 'gamma', w.folder, 'gamma')
  for (const query of EVERY_READ)
    expect(withoutTokens(engine.read(query))).toEqual(withoutTokens(w.reader().read(query)))
})

it("answers as a fresh reader does after another connection changes the database's structure", () => {
  const w = world()
  const engine = w.reader()
  for (const query of EVERY_READ) engine.read(query)
  const indexes = w.db
    .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL")
    .all() as { name: string; sql: string }[]
  expect(indexes.length).toBeGreaterThan(5)
  const sameAsFresh = (): void => {
    for (const query of EVERY_READ)
      expect(withoutTokens(engine.read(query))).toEqual(withoutTokens(w.reader().read(query)))
  }
  // Every index a kept statement may name goes, then comes back, then a table gains a column.
  for (const { name } of indexes) w.db.exec(`DROP INDEX "${name}"`)
  sameAsFresh()
  for (const { sql } of indexes) w.db.exec(sql)
  sameAsFresh()
  w.db.exec('ALTER TABLE provider_session ADD COLUMN fictional_column TEXT')
  adoptOwnerWithChild(w.store, 'gamma', w.folder, 'gamma')
  sameAsFresh()
})

it('answers as a fresh reader does after a read is cancelled anywhere in it', () => {
  const w = world()
  const engine = w.reader()
  for (const query of EVERY_READ) {
    let cancelled = 0
    // Every early place, then places further and further apart.
    for (let after = 0; ; after += 1 + Math.floor(after / 4)) {
      let checks = 0
      try {
        engine.read(query, () => ++checks > after)
        break
      } catch (error) {
        expect(error).toMatchObject({ reason: 'cancelled' })
        cancelled++
      }
      expect(withoutTokens(engine.read(query))).toEqual(withoutTokens(w.reader().read(query)))
    }
    expect(cancelled).toBeGreaterThan(3)
  }
})

it('stops a cancelled listing at its current ledger and releases its read transaction', () => {
  const w = world()
  for (const id of ['alpha', 'beta']) {
    w.store.append(
      id,
      w.store.nextOrdinal(id),
      { type: 'question_asked', requestId: 'question', prompt: 'Which one?', questions: [] },
      2,
    )
  }
  const engine = w.reader()
  const reader = connectionOf(engine)
  const questions = statementOf(engine, prepareQuestionsRaised(reader).source)
  const iterate = questions.iterate.bind(questions)
  const owners: unknown[] = []
  let cancelled = false
  vi.spyOn(questions, 'iterate').mockImplementation(function* (...args) {
    owners.push(args[0])
    for (const row of iterate(...args)) {
      if (args[0] === 'alpha') cancelled = true
      yield row
    }
  })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const query = { kind: 'listing' } as const
  expect(() => engine.read(query, () => cancelled)).toThrow(
    expect.objectContaining({ reason: 'cancelled' }),
  )
  expect(cancelled).toBe(true)
  expect(owners).toEqual(['alpha'])
  expect(warn).not.toHaveBeenCalled()
  expect(reader.inTransaction).toBe(false)
  expect(w.db.pragma('wal_checkpoint(TRUNCATE)', { simple: true })).toBe(0)
  expect(withoutTokens(engine.read(query))).toEqual(withoutTokens(w.reader().read(query)))
})

it('gives a use its own statement while the kept one is being read', () => {
  const engine = world().reader()
  const sql = 'SELECT id FROM provider_session ORDER BY id'
  const kept = statementOf(engine, sql)
  expect(statementOf(engine, sql)).toBe(kept)
  const rows = kept.iterate()
  rows.next()
  const second = statementOf(engine, sql)
  expect(second).not.toBe(kept)
  expect(second.all().length).toBeGreaterThan(1)
  rows.return?.()
  expect(statementOf(engine, sql)).toBe(kept)
})

it('registers an SQL function of one name once', () => {
  const registered = vi.fn()
  const db = registeringOnce({ function: registered } as unknown as AppDatabase)
  db.function('one', () => 1)
  db.function('one', () => 1)
  db.function('two', { deterministic: true }, () => 2)
  expect(registered.mock.calls.map(([name]) => name as string)).toEqual(['one', 'two'])
})

it('keeps no more statements when there is more to read', () => {
  const w = world()
  const engine = w.reader()
  const kept = (): number =>
    (engine as unknown as { statements: ReadonlyMap<string, AppStatement> }).statements.size
  const readAll = (ids: readonly string[]): void => {
    const pieces = ids.map((id) => `${id}-child`)
    for (const query of [
      ...EVERY_READ,
      { kind: 'reconciliation-owners' },
      { kind: 'reconciliation-folds', holders: ids },
      { kind: 'pieces-given', givers: ids, andTheirHolders: true },
      { kind: 'board-given', givers: ids, listing: 'all', limit: 5, kept: pieces },
      { kind: 'open-requests', requests: pieces },
      { kind: 'publication', kept: pieces.map((piece) => ({ piece, resources: [piece] })) },
      ...ids.flatMap((id) => [
        { kind: 'work-given-edges', sessionId: id },
        { kind: 'schedule-evidence', sessionId: id },
        { kind: 'link-state', nameNeeded: true, sessionId: id, represented: ids },
        { kind: 'files', sessionId: id, givers: ids },
      ]),
    ] as WindowReadQuery[])
      engine.read(query)
  }
  readAll(['alpha', 'beta'])
  const before = kept()
  expect(before).toBeGreaterThan(100)
  const more = Array.from({ length: 12 }, (_, at) => `more-${at}`)
  for (const id of more) adoptOwnerWithChild(w.store, id, w.folder, id)
  for (let round = 0; round < 3; round++) readAll(['alpha', 'beta', ...more])
  expect(kept()).toBe(before)
})

it('uses an index that was not there yet when it first read', () => {
  const w = world()
  const indexes = w.db
    .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL")
    .all() as { name: string; sql: string }[]
  for (const { name } of indexes) w.db.exec(`DROP INDEX "${name}"`)
  const engine = w.reader()
  for (const query of EVERY_READ) engine.read(query)
  const hinted = (): string[] =>
    [
      ...(engine as unknown as { statements: ReadonlyMap<string, AppStatement> }).statements.keys(),
    ].filter((sql) => sql.startsWith(WORKER_KEEPS_ITS_HINT) && sql.includes('INDEXED BY'))
  expect(hinted()).toEqual([])
  for (const { sql } of indexes) w.db.exec(sql)
  for (const query of EVERY_READ) engine.read(query)
  expect(hinted().length).toBeGreaterThan(0)
})
