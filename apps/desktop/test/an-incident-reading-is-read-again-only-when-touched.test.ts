import Database from 'better-sqlite3'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import type { AppDatabase } from '../src/main/db/connection'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import type { WindowReadQuery, WindowReadResult } from '../src/main/database/window-read-protocol'
import {
  READ_ROW_OWNERS,
  READ_WITHOUT_OWNER,
  windowWriterSampler,
  type WindowWriterStamp,
} from '../src/main/database/window-writer-stamp'
import { aFilesWorkspace, aGivenTaskTold } from './helpers/a-given-task-told'

/**
 * The incidents read keeps each conversation's reading and reads it again only once a write
 * touches a conversation or piece it read. Whatever is written, the answer is the cold answer.
 */
afterEach(() => vi.restoreAllMocks())

/** The fictional files workspace, with a given task told in its holder's ledger. */
function fixture() {
  const f = aFilesWorkspace()
  return { ...f, given: aGivenTaskTold(f) }
}

/** An engine whose per-conversation recovery reads are counted: one for each reading read. */
function anEngine(file: string) {
  const engine = new WindowReadEngine(file)
  onTestFinished(() => engine.close())
  const db = (engine as unknown as { db: AppDatabase }).db
  const prepare = db.prepare.bind(db)
  const counted = { readings: 0, of: [] as string[] }
  vi.spyOn(db, 'prepare').mockImplementation((sql) => {
    const statement = prepare(sql)
    if (sql.includes("type = 'work_recovery'")) {
      const get = statement.get.bind(statement)
      vi.spyOn(statement, 'get').mockImplementation((...args: unknown[]) => {
        counted.readings++
        counted.of.push(String(args[0]))
        return get(...(args as []))
      })
    }
    return statement
  })
  return { engine, counted }
}

const withoutTokens = (result: WindowReadResult) =>
  JSON.parse(
    JSON.stringify(result, (key, value: unknown) => (key === 'cacheToken' ? undefined : value)),
  )

/** Reads incidents as the host asks: reusing under the last token, with what moved since. */
function aReader(f: ReturnType<typeof fixture>) {
  const sample = windowWriterSampler(f.db, () => true)
  const { engine, counted } = anEngine(f.file)
  let kept: { stamp: WindowWriterStamp; token: string } | undefined
  return {
    counted,
    /** The conversations whose kept reading names `id` among what it read. */
    readersOf(id: string) {
      const readings = (
        engine as unknown as { readings: Map<string, { deps: ReadonlySet<string> }> }
      ).readings
      return [...readings].filter(([, kept]) => kept.deps.has(id)).map(([owner]) => owner)
    },
    read() {
      const before = sample({ kind: 'incidents' })!
      const changed = kept && sample.changedOwners!(kept.stamp, before)
      const touched = kept && sample.touchedOwners!(kept.stamp, before)
      const query: WindowReadQuery =
        kept === undefined || changed == null
          ? { kind: 'incidents' }
          : {
              kind: 'incidents',
              reuse: {
                token: kept.token,
                changed: [...changed],
                ...(touched == null ? {} : { touched: [...touched] }),
              },
            }
      counted.readings = 0
      counted.of = []
      const result = engine.read(query)
      if (result.kind !== 'incidents') throw new Error('no incidents')
      kept = { stamp: before, token: result.routing.cacheToken! }
      return withoutTokens(result)
    },
  }
}

/** A fresh engine's answer, closed at once: an open file keeps Windows from removing the root. */
function cold(f: ReturnType<typeof fixture>) {
  const engine = new WindowReadEngine(f.file)
  try {
    return withoutTokens(engine.read({ kind: 'incidents' }))
  } finally {
    engine.close()
  }
}

it('reads no conversation again when nothing was written, and gives the cold answer', () => {
  const f = fixture()
  const reader = aReader(f)
  reader.read()
  expect(reader.counted.readings).toBeGreaterThan(1)
  expect(reader.read()).toEqual(cold(f))
  expect(reader.counted.readings).toBe(0)
})

it.each([
  ['an event', (f: ReturnType<typeof fixture>) => f.status(f.given.holder, 'working')],
  [
    'a turn',
    (f: ReturnType<typeof fixture>) =>
      f.db
        .prepare(
          `INSERT INTO turn (id, session_id, ordinal, prompt, opened_at)
           VALUES ('fictional-turn', ?, 9999, 'fictional', 1)`,
        )
        .run(f.given.holder),
  ],
  [
    'a work row',
    (f: ReturnType<typeof fixture>) =>
      f.db.prepare(`UPDATE work SET title = 'Renamed' WHERE id = ?`).run(f.given.id),
  ],
  [
    'a conversation row',
    (f: ReturnType<typeof fixture>) =>
      f.db
        .prepare(`UPDATE provider_session SET cwd = '/fictional/moved' WHERE id = ?`)
        .run(f.given.holder),
  ],
])(
  'after %s, reads again only the conversations it touches and gives the cold answer',
  (_, write) => {
    const f = fixture()
    const reader = aReader(f)
    const first = reader.counted
    reader.read()
    const all = first.readings
    write(f)
    expect(reader.read()).toEqual(cold(f))
    expect(reader.counted.readings).toBeGreaterThan(0)
    expect(reader.counted.readings).toBeLessThan(all)
  },
)

it('after a write in another conversation, reads again exactly the readings that read its rows', () => {
  const f = fixture()
  const reader = aReader(f)
  reader.read()
  const readers = reader.readersOf(f.given.holder).sort()
  expect(readers).toContain(f.given.holder)
  // The held piece moves in its holder's ledger, which its giver's conversation does not own.
  f.status(f.given.holder, 'ended')
  expect(reader.read()).toEqual(cold(f))
  expect([...reader.counted.of].sort()).toEqual(readers)
})

it('after a write it cannot place, reads every conversation again', () => {
  const f = fixture()
  const reader = aReader(f)
  reader.read()
  const all = reader.counted.readings
  f.db.prepare(`INSERT OR REPLACE INTO work_sequence (scope, last) VALUES ('fictional', 7)`).run()
  expect(reader.read()).toEqual(cold(f))
  expect(reader.counted.readings).toBe(all)
})

it('another connection’s commit reads every conversation again', () => {
  const f = fixture()
  const reader = aReader(f)
  reader.read()
  const all = reader.counted.readings
  const other = new Database(f.file)
  other.prepare(`UPDATE work SET title = 'Elsewhere' WHERE id = ?`).run(f.given.id)
  other.close()
  expect(reader.read()).toEqual(cold(f))
  expect(reader.counted.readings).toBe(all)
})

it('every table an incidents read reads is one whose writes are placed or read again in full', () => {
  const f = fixture()
  const tables = (
    f.db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all() as { name: string }[]
  ).map((row) => row.name)
  const read = new Set<string>()
  const engine = new WindowReadEngine(f.file)
  onTestFinished(() => engine.close())
  const db = (engine as unknown as { db: AppDatabase }).db
  const prepare = db.prepare.bind(db)
  vi.spyOn(db, 'prepare').mockImplementation((sql) => {
    const text = sql.replace(/'[^']*'/g, "''")
    for (const table of tables)
      if (new RegExp(`(?<![\\w.])(main\\.)?${table}(?!\\w)`).test(text)) read.add(table)
    return prepare(sql)
  })
  engine.read({ kind: 'incidents' })
  const placed = new Set([
    'events',
    'derived_generation',
    ...Object.keys(READ_ROW_OWNERS),
    ...READ_WITHOUT_OWNER,
  ])
  expect([...read].filter((table) => !placed.has(table))).toEqual([])
})
