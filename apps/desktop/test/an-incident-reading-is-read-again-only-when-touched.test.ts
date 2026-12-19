import Database from 'better-sqlite3'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import type { AppDatabase } from '../src/main/db/connection'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import type { WindowReadQuery } from '../src/main/database/window-read-protocol'
import {
  READ_ROW_OWNERS,
  READ_WITHOUT_OWNER,
  windowWriterSampler,
  type WindowWriterStamp,
} from '../src/main/database/window-writer-stamp'
import { untouchedPart } from '../src/main/database/window-read-protocol'
import { aFilesWorkspace, aGivenTaskTold } from './helpers/a-given-task-told'
import { canonicalWindowFacts } from './helpers/canonical-window-facts'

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
        engine as unknown as {
          readings: Map<string, { incident?: { deps: ReadonlySet<string> } }>
        }
      ).readings
      return [...readings]
        .filter(([, kept]) => kept.incident?.deps.has(id) === true)
        .map(([owner]) => owner)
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
      return canonicalWindowFacts(result)
    },
  }
}

/** A fresh engine's answer, closed at once: an open file keeps Windows from removing the root. */
function cold(f: ReturnType<typeof fixture>) {
  const engine = new WindowReadEngine(f.file)
  try {
    return canonicalWindowFacts(engine.read({ kind: 'incidents' }))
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

it.each([
  ['the held piece’s holder', (f: ReturnType<typeof fixture>) => f.status(f.given.holder, 'ended')],
  [
    'a work row',
    (f: ReturnType<typeof fixture>) =>
      f.db.prepare(`UPDATE work SET title = 'Renamed' WHERE id = ?`).run(f.given.id),
  ],
])(
  'after a write to %s, what a sweep reply keeps of its folds and reads is what a fresh reply answers',
  (_, write) => {
    const f = fixture()
    const sample = windowWriterSampler(f.db, () => true)
    const engine = new WindowReadEngine(f.file)
    onTestFinished(() => engine.close())
    const owners = engine.read({ kind: 'reconciliation-owners' })
    if (owners.kind !== 'reconciliation-owners') throw new Error('no reconciliation owners')
    const sweep = () => {
      const reply = engine.read({ kind: 'reconciliation-folds', holders: [...owners.owners] })
      if (reply.kind !== 'reconciliation-folds') throw new Error('no reconciliation folds')
      return reply
    }
    const before = sample({ kind: 'reconciliation-folds', holders: [] })!
    const old = sweep()
    write(f)
    const touched = sample.touchedOwners!(
      before,
      sample({ kind: 'reconciliation-folds', holders: [] })!,
    )
    expect(touched).not.toBeNull()
    const kept = untouchedPart(old, new Set(touched))
    const fresh = sweep()
    // What was read, without what it was read from.
    const bare = (one: object) =>
      Object.fromEntries(Object.entries(one).filter(([k]) => k !== 'deps'))
    const freshOwners = new Map(fresh.owners.map((one) => [one.sessionId, bare(one)]))
    const freshReads = new Map((fresh.reads ?? []).map((one) => [one.key, bare(one)]))
    for (const owner of kept.owners) expect(bare(owner)).toEqual(freshOwners.get(owner.sessionId))
    for (const one of kept.reads ?? []) expect(bare(one)).toEqual(freshReads.get(one.key))
    // The write's own holder is never kept.
    expect(kept.owners.map((one) => one.sessionId)).not.toContain(f.given.holder)
    expect(kept.owners.length + (kept.reads ?? []).length).toBeGreaterThan(0)
  },
)

it.each([
  'an incidents read',
  'a listing read',
  'a routes read',
  'a reconciliation sweep',
  'a Work read',
  'a relationship read',
  'a Files read',
])('every table %s reads is one whose writes are placed or read again in full', (what) => {
  const f = fixture()
  const tables = (
    f.db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all() as {
      name: string
    }[]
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
  if (what === 'an incidents read') engine.read({ kind: 'incidents' })
  else if (what === 'a listing read') engine.read({ kind: 'listing' })
  else if (what === 'a routes read') engine.read({ kind: 'routes' })
  else if (what === 'a Work read') engine.read({ kind: 'work-given', sessionId: f.given.giver })
  else if (what === 'a relationship read')
    engine.read({ kind: 'work-given-edges', sessionId: f.given.giver })
  else if (what === 'a Files read')
    engine.read({ kind: 'files', sessionId: f.given.holder, givers: [f.given.giver] })
  else {
    const owners = engine.read({ kind: 'reconciliation-owners' })
    if (owners.kind !== 'reconciliation-owners') throw new Error('no reconciliation owners')
    expect(owners.owners).toContain(f.given.holder)
    read.clear()
    engine.read({ kind: 'reconciliation-folds', holders: [...owners.owners] })
  }
  const placed = new Set([
    'events',
    'derived_generation',
    ...Object.keys(READ_ROW_OWNERS),
    ...READ_WITHOUT_OWNER,
  ])
  expect([...read].filter((table) => !placed.has(table))).toEqual([])
})
