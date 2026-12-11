import { afterEach, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { sameWindowWriter } from '../src/main/database/window-stamps'
import type { WindowReadResult } from '../src/main/database/window-read-protocol'
import {
  WINDOW_CHECKPOINT_CHARS_AT_ONCE,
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
  // Each of three rows alone is over half a batch, so the three need at least two batches.
  const brief = 'A long fictional brief. '.repeat(400_000)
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
        title: 'Fictional long brief',
        brief,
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
    const chars = rows.reduce((sum, row) => sum + row.answer.length, 0)
    expect(chars - rows.at(-1)!.answer.length).toBeLessThan(WINDOW_CHECKPOINT_CHARS_AT_ONCE)
  }
  const restarted = anEngine(f.file, madeBy)
  expect(withoutToken(restarted.engine.read({ kind: 'listing' }))).toEqual(withoutToken(listing))
  expect(restarted.counted.rows).toBe(0)
})
