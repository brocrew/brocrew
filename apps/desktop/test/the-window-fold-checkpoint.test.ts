import { serialize } from 'node:v8'
import { afterEach, expect, expectTypeOf, it, vi } from 'vitest'
import type { z } from 'zod'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { sameWindowWriter } from '../src/main/database/window-stamps'
import { windowReadResult, type WindowReadResult } from '../src/main/database/window-read-protocol'
import type { SnapshotFoldAnswers } from '../src/main/db/ledger-fold-state'
import {
  WINDOW_CHECKPOINT_BYTES_AT_ONCE,
  WINDOW_CHECKPOINT_ROWS_AT_ONCE,
  type CheckpointRow,
} from '../src/main/db/window-fold-checkpoint'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { aFilesWorkspace, aGivenTaskTold } from './helpers/a-given-task-told'
import { aFoldCountingEngine } from './helpers/fold-counting-engine'

/**
 * After a restart the window's first list starts from the checkpoint of its folds: a ledger whose
 * kept fold is proven current is not folded again, and the answer is the cold answer. An append, a
 * rewrite in place and a new build each fold that ledger again.
 */
afterEach(() => vi.restoreAllMocks())

/** The fictional files workspace, its conversations each with a status row to fold. */
function fixture() {
  const f = aFilesWorkspace()
  const conversations = (
    f.db.prepare('SELECT id FROM provider_session ORDER BY id').all() as { id: string }[]
  ).map((row) => row.id)
  for (const id of conversations) f.status(id, 'working')
  const given = aGivenTaskTold(f)
  f.status(given.holder, 'working')
  return { ...f, holder: given.holder }
}

const anEngine = aFoldCountingEngine

const withoutToken = (result: WindowReadResult) => {
  const { cacheToken: _token, ...rest } = result as WindowReadResult & { cacheToken?: string }
  void _token
  return rest
}

/** The engine's kept checkpoint folds, each conversation's answer as kept. */
function keptFolds(engine: ReturnType<typeof anEngine>['engine']) {
  const answers = (engine as unknown as { answers: SnapshotFoldAnswers }).answers
  return Object.fromEntries(
    ['pieces', 'routes', 'question-states'].map((fold) => [
      fold,
      new Map([...(answers.get(fold) ?? [])].sort(([a], [b]) => (a < b ? -1 : 1))),
    ]),
  )
}

/** Whether each kept piece row is the same object in the answer and in the fold carried on. */
function sharedRows(folds: ReturnType<typeof keptFolds>) {
  return [...folds.pieces!].map(([id, kept]) => {
    const { answer, fold } = kept.answer as {
      answer: readonly object[]
      fold: { rows: readonly object[] } | null
    }
    return [id, answer.map((row, at) => fold?.rows[at] === row)]
  })
}

/** A cold read's kept folds beside a restart's from the checkpoint, after both listed. */
function coldAndSeeded(f: ReturnType<typeof fixture>, madeBy: string) {
  const cold = anEngine(f.file)
  cold.engine.read({ kind: 'listing' })
  const seeded = anEngine(f.file, madeBy)
  seeded.engine.read({ kind: 'listing' })
  return { cold: keptFolds(cold.engine), seeded: keptFolds(seeded.engine), counted: seeded.counted }
}

const seenAt = (db: AppDatabase) => BigInt(db.pragma('data_version', { simple: true }) as number)

function keepTheCheckpoint(f: ReturnType<typeof fixture>, madeBy: string) {
  const { engine } = anEngine(f.file, madeBy)
  const listing = engine.read({ kind: 'listing' }) as WindowReadResult & { cacheToken: string }
  const kept = engine.read({
    kind: 'checkpoint',
    reuse: { token: listing.cacheToken, changed: [] },
  })
  if (kept.kind !== 'checkpoint') throw new Error('no checkpoint')
  expect(kept.rows.length).toBeGreaterThan(0)
  expect(f.store.keepWindowFoldCheckpoint(madeBy, kept.rows, seenAt(f.db))).toBe(true)
  return withoutToken(listing)
}

it('a restarted reader starts from the checkpoint and gives the cold answer, folding nothing', () => {
  const f = fixture()
  const cold = keepTheCheckpoint(f, 'fictional-build')
  const restarted = anEngine(f.file, 'fictional-build')
  expect(withoutToken(restarted.engine.read({ kind: 'listing' }))).toEqual(cold)
  expect(restarted.counted.rows).toBe(0)
})

it('a read after one was abandoned starts from the checkpoint, folding nothing, under its old token', () => {
  const f = fixture()
  const cold = keepTheCheckpoint(f, 'fictional-build')
  const { engine, counted } = anEngine(f.file, 'fictional-build')
  const listing = engine.read({ kind: 'listing' }) as WindowReadResult & { cacheToken: string }
  const reuse = { token: listing.cacheToken, changed: [] }
  expect(() => engine.read({ kind: 'listing', reuse }, () => true)).toThrow()
  counted.rows = 0
  expect(withoutToken(engine.read({ kind: 'listing', reuse }))).toEqual(cold)
  expect(counted.rows).toBe(0)
})

it('an append, a rewrite in place and another build each fold again and still give the cold answer', () => {
  const f = fixture()
  keepTheCheckpoint(f, 'fictional-build')
  const coldNow = () => withoutToken(anEngine(f.file).engine.read({ kind: 'listing' }))

  f.status(f.holder, 'idle')
  const appended = anEngine(f.file, 'fictional-build')
  expect(withoutToken(appended.engine.read({ kind: 'listing' }))).toEqual(coldNow())
  expect(appended.counted.rows).toBeGreaterThan(0)

  keepTheCheckpoint(f, 'fictional-build')
  f.db
    .prepare(
      `UPDATE events SET payload = '{"type":"status","state":"ended"}'
        WHERE session_id = ? AND type = 'status'
          AND ordinal = (SELECT max(ordinal) FROM events WHERE session_id = ?)`,
    )
    .run(f.holder, f.holder)
  const rewritten = anEngine(f.file, 'fictional-build')
  expect(withoutToken(rewritten.engine.read({ kind: 'listing' }))).toEqual(coldNow())
  expect(rewritten.counted.rows).toBeGreaterThan(0)

  keepTheCheckpoint(f, 'fictional-build')
  const otherBuild = anEngine(f.file, 'another-build')
  expect(withoutToken(otherBuild.engine.read({ kind: 'listing' }))).toEqual(coldNow())
  expect(otherBuild.counted.rows).toBeGreaterThan(0)
})

it('a restart keeps exactly the folds a cold read keeps, its piece rows shared as the cold ones are', () => {
  const f = fixture()
  keepTheCheckpoint(f, 'fictional-build')
  const { cold, seeded, counted } = coldAndSeeded(f, 'fictional-build')
  expect(counted.rows).toBe(0)
  expect(cold.pieces!.size).toBeGreaterThan(0)
  expect(seeded).toStrictEqual(cold)
  expect(sharedRows(seeded)).toEqual(sharedRows(cold))
  expect(sharedRows(cold).flatMap(([, shared]) => shared as boolean[])).toContain(true)
})

it('folds seeded from the checkpoint and carried on over an append are the cold folds', () => {
  const f = fixture()
  keepTheCheckpoint(f, 'fictional-build')
  const restarted = anEngine(f.file, 'fictional-build')
  const listing = restarted.engine.read({ kind: 'listing' }) as WindowReadResult & {
    cacheToken: string
  }
  expect(restarted.counted.rows).toBe(0)
  f.status(f.holder, 'idle')
  // The same reader, reusing what it seeded: the holder's kept folds are carried on, not refolded.
  const carried = restarted.engine.read({
    kind: 'listing',
    reuse: { token: listing.cacheToken, changed: [] },
  })
  const cold = anEngine(f.file)
  expect(withoutToken(carried)).toEqual(withoutToken(cold.engine.read({ kind: 'listing' })))
  expect(keptFolds(restarted.engine)).toStrictEqual(keptFolds(cold.engine))
  // Carried on, not refolded: fewer piece-fold rows walked than the cold fold walks.
  expect(restarted.counted.rows).toBeLessThan(cold.counted.rows)
})

it('a restart from the checkpoint keeps the stall evidence a cold read keeps', () => {
  const f = fixture()
  const given = f.db
    .prepare(
      `SELECT id, given_by_session_id AS giver FROM work
        WHERE given_by_session_id IS NOT NULL ORDER BY id LIMIT 1`,
    )
    .get() as { id: string; giver: string }
  // The piece stalls when its holder's turn ends, its giver is told, and a legacy cut covers it.
  f.status(f.holder, 'idle')
  f.store.append(
    given.giver,
    f.store.nextOrdinal(given.giver),
    { type: 'work_stall_told', piece: given.id, cause: 'turn_ended', how: 'pushed' } as never,
    3,
  )
  f.db
    .prepare(
      'INSERT OR REPLACE INTO work_legacy_stall_cut(session_id, generation, through_ordinal) VALUES (?, 0, ?)',
    )
    .run(f.holder, 1_000_000)
  const legacy = (engine: ReturnType<typeof anEngine>['engine']) => {
    const read = engine.read({ kind: 'incidents' })
    if (read.kind !== 'incidents') throw new Error('no incidents')
    return read.owners.find((one) => one.sessionId === f.holder)?.history.legacy
  }
  const cold = legacy(anEngine(f.file).engine)
  expect(cold).toContainEqual([given.id, given.giver, { value: true }])
  keepTheCheckpoint(f, 'fictional-build')
  const restarted = anEngine(f.file, 'fictional-build')
  const listing = restarted.engine.read({ kind: 'listing' }) as WindowReadResult & {
    cacheToken: string
  }
  const reused = () => {
    const read = restarted.engine.read({
      kind: 'incidents',
      reuse: { token: listing.cacheToken, changed: [] },
    })
    if (read.kind !== 'incidents') throw new Error('no incidents')
    return read.owners.find((one) => one.sessionId === f.holder)?.history.legacy
  }
  expect(reused()).toEqual(cold)
  expect(restarted.counted.rows).toBe(0)

  // Carried on from the seeded fold over an append that leaves the stall as it was.
  f.store.append(
    f.holder,
    f.store.nextOrdinal(f.holder),
    { type: 'work_retitled', piece: given.id, title: 'Fictional retitle', by: null } as never,
    3,
  )
  const carried = reused()
  const coldEngine = anEngine(f.file)
  const coldAgain = legacy(coldEngine.engine)
  expect(coldAgain).toContainEqual([given.id, given.giver, { value: true }])
  expect(carried).toEqual(coldAgain)
  // Carried on, not refolded: fewer piece-fold rows walked than the cold fold walks.
  expect(restarted.counted.rows).toBeLessThan(coldEngine.counted.rows)
})

it('a restart seeds the incidents read’s own folds too, and its first incidents answer is the cold one', () => {
  const f = fixture()
  const madeBy = 'fictional-build'
  const incidentFolds = (engine: ReturnType<typeof anEngine>['engine']) => {
    const answers = (engine as unknown as { answers: SnapshotFoldAnswers }).answers
    return ['reconciliation', 'messages'].map((fold) =>
      [...(answers.get(fold)?.keys() ?? [])].sort(),
    )
  }
  const incidentsAfterListing = (engine: ReturnType<typeof anEngine>['engine']) => {
    const listing = engine.read({ kind: 'listing' }) as WindowReadResult & { cacheToken: string }
    const read = engine.read({
      kind: 'incidents',
      reuse: { token: listing.cacheToken, changed: [] },
    })
    if (read.kind !== 'incidents') throw new Error('no incidents')
    return { token: listing.cacheToken, owners: read.owners }
  }
  const { engine } = anEngine(f.file, madeBy)
  const { token } = incidentsAfterListing(engine)
  const kept = engine.read({ kind: 'checkpoint', reuse: { token, changed: [] } })
  if (kept.kind !== 'checkpoint') throw new Error('no checkpoint')
  expect(f.store.keepWindowFoldCheckpoint(madeBy, kept.rows, seenAt(f.db))).toBe(true)
  const folded = incidentFolds(engine)
  expect(folded.every((owners) => owners.length > 0)).toBe(true)

  const restarted = anEngine(f.file, madeBy).engine
  restarted.read({ kind: 'listing' })
  // Seeded at the restart's first read, before any incidents read made them.
  expect(incidentFolds(restarted)).toEqual(folded)
  expect(incidentsAfterListing(restarted).owners).toEqual(
    incidentsAfterListing(anEngine(f.file).engine).owners,
  )
})

it('keeping the checkpoint moves no window answer', () => {
  const f = fixture()
  const sample = windowWriterSampler(f.db, () => true)
  const before = sample({ kind: 'listing' })
  keepTheCheckpoint(f, 'fictional-build')
  expect(sameWindowWriter(before, sample({ kind: 'listing' }))).toBe(true)
})

it('a commit by another connection after the writer looked keeps nothing, so no rewrite slips in', () => {
  const f = fixture()
  const { engine } = anEngine(f.file, 'fictional-build')
  const listing = engine.read({ kind: 'listing' }) as WindowReadResult & { cacheToken: string }
  const kept = engine.read({
    kind: 'checkpoint',
    reuse: { token: listing.cacheToken, changed: [] },
  })
  if (kept.kind !== 'checkpoint') throw new Error('no checkpoint')
  const looked = seenAt(f.db)
  const other = openDatabase(f.file)
  other
    .prepare(
      `UPDATE events SET payload = '{"type":"status","state":"ended"}'
        WHERE session_id = ? AND type = 'status'`,
    )
    .run(f.holder)
  other.close()
  expect(f.store.keepWindowFoldCheckpoint('fictional-build', kept.rows, looked)).toBe(false)
  expect(f.db.prepare('SELECT count(*) AS n FROM window_fold_checkpoint').get()).toEqual({ n: 0 })
})

it('a checkpoint reply that replaces saved rows passes the reader’s reply check (1531)', () => {
  const f = fixture()
  keepTheCheckpoint(f, 'fictional-build')
  // Another build's reader offers every row again, each replacing the one saved at its key.
  const { engine } = anEngine(f.file, 'another-build')
  const listing = engine.read({ kind: 'listing' }) as WindowReadResult & { cacheToken: string }
  const reply = engine.read({
    kind: 'checkpoint',
    reuse: { token: listing.cacheToken, changed: [] },
  })
  if (reply.kind !== 'checkpoint') throw new Error('no checkpoint')
  expect(reply.rows.some((row) => (row.replacedBytes ?? 0) > 0)).toBe(true)
  expect(windowReadResult.safeParse(reply).success).toBe(true)
})

it('every top-level field a reply type names is one the strict reply schema accepts (1556)', () => {
  type Parsed = z.infer<typeof windowReadResult>
  type Kind = WindowReadResult['kind']
  type Unaccepted = {
    [K in Kind]: Exclude<
      keyof Extract<WindowReadResult, { kind: K }>,
      keyof Extract<Parsed, { kind: K }>
    >
  }[Kind]
  expectTypeOf<Unaccepted>().toEqualTypeOf<never>()
  expectTypeOf<Exclude<Kind, Parsed['kind']>>().toEqualTypeOf<never>()
})

it('offers checkpoint rows again after the first attempt was not saved', () => {
  const f = fixture()
  const madeBy = 'fictional-build'
  const { engine } = anEngine(f.file, madeBy)
  const listing = engine.read({ kind: 'listing' }) as WindowReadResult & { cacheToken: string }
  const checkpoint = () => {
    const result = engine.read({
      kind: 'checkpoint',
      reuse: { token: listing.cacheToken, changed: [] },
    })
    if (result.kind !== 'checkpoint') throw new Error('no checkpoint')
    return result.rows
  }

  const first = checkpoint()
  expect(first.length).toBeGreaterThan(0)
  const looked = seenAt(f.db)
  const other = openDatabase(f.file)
  try {
    other
      .prepare('UPDATE provider_session SET updated_at = updated_at + 1 WHERE id = ?')
      .run(f.holder)
  } finally {
    other.close()
  }
  expect(f.store.keepWindowFoldCheckpoint(madeBy, first, looked)).toBe(false)

  const retry = checkpoint()
  expect(retry).toEqual(first)
  expect(f.store.keepWindowFoldCheckpoint(madeBy, retry, seenAt(f.db))).toBe(true)
})

it('a new build keeps its checkpoint a bounded batch at a time, and a restart from it folds nothing', () => {
  const f = fixture()
  // Each of three rows alone is over half a batch, so the three need at least two batches. Kept
  // folds hold no brief, so the length is in the title.
  const title = 'A long fictional title. '.repeat(400_000)
  const holders = (
    f.db.prepare('SELECT id FROM provider_session ORDER BY id').all() as { id: string }[]
  )
    .map((row) => row.id)
    .filter((id) => f.store.rootOf(id) !== null)
    .slice(0, 3)
  expect(holders).toHaveLength(3)
  for (const [n, holder] of holders.entries()) {
    const root = f.store.rootOf(holder)!
    f.store.append(
      holder,
      f.store.nextOrdinal(holder),
      {
        type: 'work_given',
        piece: `fictional-long-${n}`,
        label: `${root.label}.9${n}`,
        parent: root.piece,
        givenBy: holders[0],
        title,
        brief: 'Fictional',
      } as never,
      3,
    )
  }
  const madeBy = 'fictional-build'
  const { engine } = anEngine(f.file, madeBy)
  const listing = engine.read({ kind: 'listing' }) as WindowReadResult & { cacheToken: string }
  const batches: (readonly CheckpointRow[])[] = []
  for (let n = 0; n < 10; n++) {
    const kept = engine.read({
      kind: 'checkpoint',
      reuse: { token: listing.cacheToken, changed: [] },
    })
    if (kept.kind !== 'checkpoint') throw new Error('no checkpoint')
    if (kept.rows.length === 0) break
    batches.push(kept.rows)
    expect(f.store.keepWindowFoldCheckpoint(madeBy, kept.rows, seenAt(f.db))).toBe(true)
  }

  expect(batches.length).toBeGreaterThan(1)
  for (const rows of batches) {
    const bytes = rows.reduce((sum, row) => sum + row.answer.length, 0)
    expect(bytes - rows.at(-1)!.answer.length).toBeLessThan(WINDOW_CHECKPOINT_BYTES_AT_ONCE)
  }
  // Each title is written once, though the answer, the fold's rows and its open map all hold it.
  const largest = Math.max(...batches.flat().map((row) => row.answer.length))
  expect(largest).toBeGreaterThan(title.length)
  expect(largest).toBeLessThan(1.5 * title.length)
  const restarted = anEngine(f.file, madeBy)
  expect(withoutToken(restarted.engine.read({ kind: 'listing' }))).toEqual(withoutToken(listing))
  expect(restarted.counted.rows).toBe(0)
})

it('a new build removes the old build’s rows a bounded batch per write, and a restart still folds nothing', () => {
  const f = fixture()
  keepTheCheckpoint(f, 'old-build')
  // Rows of conversations since removed: no later save of theirs replaces them.
  const insert = f.db.prepare(
    `INSERT INTO window_fold_checkpoint (fold, session_id, made_by, generation, newest, fold_rows, answer)
     VALUES ('pieces', ?, 'old-build', 0, 1, 1, ?)`,
  )
  for (let n = 0; n < 250; n++) insert.run(`fictional-removed-${n}`, serialize({}))
  // The old build's own pieces answers are made wrong, so seeding one would change the answer.
  f.db
    .prepare(
      `UPDATE window_fold_checkpoint SET answer = ? WHERE made_by = 'old-build' AND fold = 'pieces'`,
    )
    .run(serialize({ answer: [], fold: null, stalled: new Map() }))
  const old = () =>
    (
      f.db
        .prepare(`SELECT count(*) AS n FROM window_fold_checkpoint WHERE made_by = 'old-build'`)
        .get() as { n: number }
    ).n
  const before = old()

  const { engine } = anEngine(f.file, 'new-build')
  const listing = engine.read({ kind: 'listing' }) as WindowReadResult & { cacheToken: string }
  const kept = engine.read({
    kind: 'checkpoint',
    reuse: { token: listing.cacheToken, changed: [] },
  })
  if (kept.kind !== 'checkpoint') throw new Error('no checkpoint')
  const [first, ...rest] = kept.rows
  expect(f.store.keepWindowFoldCheckpoint('new-build', [first!], seenAt(f.db))).toBe(true)
  // The first write replaced its own row in place and removed at most one batch of the rest.
  expect(before - old()).toBeLessThanOrEqual(1 + WINDOW_CHECKPOINT_ROWS_AT_ONCE)
  expect(old()).toBeGreaterThan(0)
  // Seeding from the mixed table takes only this build's rows: the cold answer still.
  const mixed = anEngine(f.file, 'new-build')
  expect(withoutToken(mixed.engine.read({ kind: 'listing' }))).toEqual(withoutToken(listing))

  expect(f.store.keepWindowFoldCheckpoint('new-build', rest, seenAt(f.db))).toBe(true)
  for (let write = 0; write < 5 && old() > 0; write++) {
    const left = old()
    expect(f.store.keepWindowFoldCheckpoint('new-build', [], seenAt(f.db))).toBe(true)
    expect(left - old()).toBeLessThanOrEqual(WINDOW_CHECKPOINT_ROWS_AT_ONCE)
  }
  expect(old()).toBe(0)

  const restarted = anEngine(f.file, 'new-build')
  expect(withoutToken(restarted.engine.read({ kind: 'listing' }))).toEqual(withoutToken(listing))
  expect(restarted.counted.rows).toBe(0)
})

it('a checkpoint write retires old answers by bytes as well as rows', () => {
  const f = fixture()
  const insert = f.db.prepare(
    `INSERT INTO window_fold_checkpoint (fold, session_id, made_by, generation, newest, fold_rows, answer)
     VALUES ('pieces', ?, 'old-build', 0, 1, 1, zeroblob(?))`,
  )
  for (let n = 0; n < 3; n++) insert.run(`fictional-old-${n}`, 600 * 1024)

  expect(f.store.keepWindowFoldCheckpoint('new-build', [], seenAt(f.db))).toBe(true)
  expect(f.db.prepare('SELECT count(*) AS n FROM window_fold_checkpoint').get()).toEqual({ n: 2 })
})
