import { afterEach, expect, it, vi } from 'vitest'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import type { WindowReadQuery, WindowReadResult } from '../src/main/database/window-read-protocol'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { aFilesWorkspace, aGivenTaskTold } from './helpers/a-given-task-told'
import { aFoldCountingEngine } from './helpers/fold-counting-engine'

/**
 * The reconciliation sweep reads the piece folds the window reads keep: asked with their token and
 * the ledgers rewritten since, it folds only a ledger that moved, and answers what a cold read does.
 */
afterEach(() => vi.restoreAllMocks())

function aSweep() {
  const f = aFilesWorkspace()
  const given = aGivenTaskTold(f)
  const sample = windowWriterSampler(f.db, () => true)
  const { engine, counted } = aFoldCountingEngine(f.file)
  const owners = engine.read({ kind: 'reconciliation-owners' })
  if (owners.kind !== 'reconciliation-owners') throw new Error('no reconciliation owners')
  const holders = [...owners.owners]
  const listing = (): { stamp: ReturnType<typeof sample>; token: string } => {
    const stamp = sample({ kind: 'listing' })
    const read = engine.read({ kind: 'listing' }) as WindowReadResult & { cacheToken: string }
    return { stamp, token: read.cacheToken }
  }
  const sweep = (kept: ReturnType<typeof listing>) => {
    const query: WindowReadQuery = {
      kind: 'reconciliation-folds',
      holders,
      reuse: {
        token: kept.token,
        changed: [...sample.changedOwners!(kept.stamp!, sample({ kind: 'listing' })!)!],
      },
    }
    counted.rows = 0
    return engine.read(query)
  }
  const cold = () => {
    const fresh = new WindowReadEngine(f.file)
    try {
      return fresh.read({ kind: 'reconciliation-folds', holders })
    } finally {
      fresh.close()
    }
  }
  return { f, given, listing, sweep, cold, counted }
}

it('folds no ledger again when nothing moved since the token, and answers as a cold sweep', () => {
  const s = aSweep()
  const kept = s.listing()
  expect(s.sweep(kept)).toEqual(s.cold())
  expect(s.counted.rows).toBe(0)
})

it('after an append or a rewrite, folds that ledger again and still answers as a cold sweep', () => {
  const s = aSweep()
  const kept = s.listing()
  s.f.status(s.given.holder, 'idle')
  expect(s.sweep(kept)).toEqual(s.cold())
  expect(s.counted.rows).toBeGreaterThan(0)
  s.f.db
    .prepare(
      `UPDATE events SET payload = '{"type":"status","state":"ended"}'
        WHERE session_id = ? AND type = 'status'`,
    )
    .run(s.given.holder)
  expect(s.sweep(s.listing())).toEqual(s.cold())
})
