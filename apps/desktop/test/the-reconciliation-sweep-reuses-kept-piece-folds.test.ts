import { afterEach, expect, it, vi } from 'vitest'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import type { WindowReadQuery, WindowReadResult } from '../src/main/database/window-read-protocol'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { aFilesWorkspace, aGivenTaskTold } from './helpers/a-given-task-told'
import { aFoldCountingEngine } from './helpers/fold-counting-engine'

/**
 * The reconciliation sweep and the link read (card 1356) read the piece folds the window reads
 * keep: asked with their token and the ledgers rewritten since, they fold only a ledger that moved,
 * and answer what a cold read does.
 */
afterEach(() => vi.restoreAllMocks())

type Asked = Extract<WindowReadQuery, { kind: 'reconciliation-folds' | 'link-state' }>
type Workspace = ReturnType<typeof aFilesWorkspace>

function aReuse(ask: (f: Workspace, given: ReturnType<typeof aGivenTaskTold>) => Asked) {
  const f = aFilesWorkspace()
  const given = aGivenTaskTold(f)
  const sample = windowWriterSampler(f.db, () => true)
  const { engine, counted } = aFoldCountingEngine(f.file)
  const query = ask(f, given)
  const listing = (): { stamp: ReturnType<typeof sample>; token: string } => {
    const stamp = sample({ kind: 'listing' })
    const read = engine.read({ kind: 'listing' }) as WindowReadResult & { cacheToken: string }
    return { stamp, token: read.cacheToken }
  }
  const warm = (kept: ReturnType<typeof listing>) => {
    counted.rows = 0
    return engine.read({
      ...query,
      reuse: {
        token: kept.token,
        changed: [...sample.changedOwners!(kept.stamp!, sample({ kind: 'listing' })!)!],
      },
    })
  }
  const cold = () => {
    const fresh = new WindowReadEngine(f.file)
    try {
      return fresh.read(query)
    } finally {
      fresh.close()
    }
  }
  /** The giver gives `piece` to `holder` under `parent`, told in the holder's ledger. */
  const give = (holder: string, parent: string, piece: string) => {
    f.db
      .prepare(
        `INSERT INTO work (id, parent_id, number, owner_session_id, given_by_session_id, title, brief, created_at)
         VALUES (?, ?, 99, ?, ?, 'Fictional child', 'Fictional brief', 4)`,
      )
      .run(piece, parent, holder, given.giver)
    f.store.append(
      holder,
      f.store.nextOrdinal(holder),
      {
        type: 'work_given',
        piece,
        label: 'W1.99',
        parent,
        givenBy: given.giver,
        title: 'Fictional child',
        brief: 'Fictional brief',
      } as never,
      4,
    )
  }
  return { f, given, listing, warm, cold, counted, give }
}

function aSweep() {
  return aReuse((f) => {
    const engine = new WindowReadEngine(f.file)
    try {
      const owners = engine.read({ kind: 'reconciliation-owners' })
      if (owners.kind !== 'reconciliation-owners') throw new Error('no reconciliation owners')
      return { kind: 'reconciliation-folds', holders: [...owners.owners] }
    } finally {
      engine.close()
    }
  })
}

function aLink() {
  return aReuse((_, given) => ({
    kind: 'link-state',
    sessionId: given.giver,
    represented: [given.giver],
    nameNeeded: true,
  }))
}

it('folds no ledger again when nothing moved since the token, and answers as a cold sweep', () => {
  const s = aSweep()
  const kept = s.listing()
  expect(s.warm(kept)).toEqual(s.cold())
  expect(s.counted.rows).toBe(0)
})

it('after an append or a rewrite, folds that ledger again and still answers as a cold sweep', () => {
  const s = aSweep()
  const kept = s.listing()
  s.f.status(s.given.holder, 'idle')
  expect(s.warm(kept)).toEqual(s.cold())
  expect(s.counted.rows).toBeGreaterThan(0)
  s.f.db
    .prepare(
      `UPDATE events SET payload = '{"type":"status","state":"ended"}'
        WHERE session_id = ? AND type = 'status'`,
    )
    .run(s.given.holder)
  expect(s.warm(s.listing())).toEqual(s.cold())
})

it('a link read folds no ledger again when nothing moved, and answers as a cold read', () => {
  const l = aLink()
  const kept = l.listing()
  // The first read with the token keeps what it folds; the next folds nothing.
  l.warm(kept)
  const answer = l.warm(kept)
  expect(answer).toMatchObject({ kind: 'link-state', given: { value: [expect.anything()] } })
  expect(answer).toEqual(l.cold())
  expect(l.counted.rows).toBe(0)
})

it('a link read answers as a cold read after a holder’s piece closes', () => {
  const l = aLink()
  const kept = l.listing()
  l.f.store.append(
    l.given.holder,
    l.f.store.nextOrdinal(l.given.holder),
    { type: 'work_closed', piece: l.given.id, by: l.given.giver } as never,
    4,
  )
  const answer = l.warm(kept)
  expect(answer).toEqual(l.cold())
  expect(answer).toMatchObject({ given: { value: [] } })
})

it.each([
  ['a new conversation', true],
  ['a holder it already gave to', false],
])('a link read answers as a cold read after the giver gives to %s', (_, fresh) => {
  const l = aLink()
  const kept = l.listing()
  l.warm(kept)
  let holder = l.given.holder
  let parent = l.given.parent
  if (fresh) {
    holder = 'fictional-new-holder'
    l.f.store.create({
      id: holder,
      provider: 'codex',
      profileId: 'fictional-holder',
      cwd: '/fictional',
      approvalMode: 'ask',
    })
    parent = l.f.store.rootOf(holder)!.piece
  }
  l.give(holder, parent, 'fictional-given-piece')
  const answer = l.warm(kept)
  expect(answer).toEqual(l.cold())
  if (answer.kind !== 'link-state') throw new Error('no link state')
  expect(JSON.stringify(answer.given)).toContain('fictional-given-piece')
})
