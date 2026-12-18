import { afterEach, expect, it, vi } from 'vitest'
import {
  recordedReadKey,
  type WindowReadQuery,
  type WindowReadResult,
} from '../src/main/database/window-read-protocol'
import type { SnapshotFoldAnswers } from '../src/main/db/ledger-fold-state'
import { createSessionStore } from '../src/main/db/session-store'
import { WindowIncidentReads } from '../src/main/db/window-incident-reads'
import { aFilesWorkspace, aGivenTaskTold } from './helpers/a-given-task-told'
import { aFoldCountingEngine } from './helpers/fold-counting-engine'

/**
 * Card 359: for a holder whose unsent cut the host recovers, the sweep reads what the closed cut
 * turn drove in its own snapshot, from the incident fold it keeps. The group is otherwise unchanged,
 * the answer is the host's direct read, and an open turn or a read that would fail there is left to
 * the host, so main's own folds end as they would.
 */
afterEach(() => vi.restoreAllMocks())

function aCutTurn(ended = true) {
  const f = aFilesWorkspace()
  const given = aGivenTaskTold(f)
  const holder = given.holder
  const append = (event: Record<string, unknown>) =>
    f.store.append(holder, f.store.nextOrdinal(holder), event as never, 4)
  append({ type: 'user_turn', text: 'Fictional work underway', drives: given.id })
  const turn = f.store.theNewestTurn(holder)!
  const tear = () =>
    f.db
      .prepare(
        `INSERT INTO events(id, session_id, ordinal, type, payload, created_at, generation)
         VALUES (?, ?, ?, 'work_status_set', '{', 4, 0)`,
      )
      .run(`torn-${f.store.nextOrdinal(holder)}`, holder, f.store.nextOrdinal(holder))
  if (ended) append({ type: 'turn', state: 'completed' })
  const { engine, counted } = aFoldCountingEngine(f.file)
  const key = recordedReadKey(['reconciliationDrivenByTurn', holder, turn])
  const sweep = (cut?: string, reuse?: { token: string; changed: string[] }) => {
    const query: WindowReadQuery = {
      kind: 'reconciliation-folds',
      holders: [holder],
      ...(cut === undefined ? {} : { cuts: [[holder, cut] as [string, string]] }),
      ...(reuse === undefined ? {} : { reuse }),
    }
    const result = engine.read(query)
    if (result.kind !== 'reconciliation-folds') throw new Error('wrong reconciliation reading')
    return result
  }
  const apart = (result: Extract<WindowReadResult, { kind: 'reconciliation-folds' }>) => ({
    offered: result.reads?.find((one) => one.key === key),
    rest: { ...result, reads: result.reads?.filter((one) => one.key !== key) },
  })
  return { f, given, holder, turn, append, tear, engine, counted, key, sweep, apart }
}

it('offers what the cut turn drove, as the direct read answers it, and leaves the group as it was', () => {
  const c = aCutTurn()
  const plain = c.sweep()
  const { offered, rest } = c.apart(c.sweep(c.turn))
  expect(offered).toEqual({
    key: c.key,
    value: c.f.store.reconciliationDrivenByTurn(c.holder, c.turn),
    skipped: [],
    deps: expect.arrayContaining([c.holder]),
  })
  expect(offered?.value).toEqual([c.given.id])
  expect(rest).toEqual(plain)
  expect(c.apart(plain).offered).toBeUndefined()
})

it('a row torn after the cut is still offered, with the group counting it', () => {
  const c = aCutTurn()
  c.tear()
  const plain = c.sweep()
  const { offered, rest } = c.apart(c.sweep(c.turn))
  expect(plain.owners[0]?.piecesSkipped).toHaveLength(1)
  expect(rest).toEqual(plain)
  expect(offered?.value).toEqual(c.f.store.reconciliationDrivenByTurn(c.holder, c.turn))
})

it('an open turn, a row torn before the cut, or a cut on an older turn, is left to the host', () => {
  const open = aCutTurn(false)
  const { offered: openOffered, rest: openRest } = open.apart(open.sweep(open.turn))
  expect(openOffered).toBeUndefined()
  expect(openRest).toEqual(open.sweep())

  const torn = aCutTurn(false)
  torn.tear()
  torn.append({ type: 'turn', state: 'completed' })
  const plain = torn.sweep()
  const { offered, rest } = torn.apart(torn.sweep(torn.turn))
  expect(offered).toBeUndefined()
  expect(rest).toEqual(plain)
  expect(() => torn.f.store.reconciliationDrivenByTurn(torn.holder, torn.turn)).toThrow(
    'the cut work could not be read',
  )

  const older = aCutTurn()
  older.append({ type: 'user_turn', text: 'Fictional later work' })
  expect(older.apart(older.sweep(older.turn)).offered).toBeUndefined()
})

it('the next sweep under the same token folds nothing again, and keeps the piece folds a sweep keeps', () => {
  const c = aCutTurn()
  const listing = c.engine.read({ kind: 'listing' }) as WindowReadResult & { cacheToken: string }
  // The holder's ledger moved since the token, so this sweep folds it again.
  c.append({ type: 'status', state: 'idle' })
  const reuse = { token: listing.cacheToken, changed: [c.holder] }
  const first = c.sweep(c.turn, reuse)
  const kept = (c.engine as unknown as { answers: SnapshotFoldAnswers }).answers
  expect([...kept.get('pieces')!.keys()]).toContain(c.holder)
  c.counted.rows = 0
  const again = c.sweep(c.turn, { token: listing.cacheToken, changed: [] })
  expect(c.counted.rows).toBe(0)
  expect(again).toEqual(first)
  expect(c.apart(again).offered?.value).toEqual([c.given.id])
})

it("main's own piece fold ends the same from a cold store, whichever way the cut is read", () => {
  for (const ended of [true, false]) {
    const c = aCutTurn(ended)
    // Two independently cold main stores: one reads the cut itself, one through the prepared group.
    const direct = createSessionStore(c.f.db)
    const prepared = createSessionStore(c.f.db)
    const reads = new WindowIncidentReads(
      () => null,
      () => null,
    )
    const proxied = reads.store(prepared)
    const snapshot = c.sweep(c.turn)
    expect(c.apart(snapshot).offered === undefined).toBe(!ended)
    const answer = reads.run(() => proxied.reconciliationDrivenByTurn(c.holder, c.turn), snapshot)
    expect(answer).toEqual(direct.reconciliationDrivenByTurn(c.holder, c.turn))
    expect(prepared.piecesAtHand(c.holder)).toEqual(direct.piecesAtHand(c.holder))
    // An open turn's direct read keeps main's piece fold, which the turn words read at hand.
    if (!ended) expect(direct.piecesAtHand(c.holder)).not.toBeNull()
  }
})
