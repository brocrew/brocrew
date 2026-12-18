import { afterEach, expect, it, vi } from 'vitest'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import type { WindowReadQuery, WindowReadResult } from '../src/main/database/window-read-protocol'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { aFilesWorkspace, aGivenTaskTold } from './helpers/a-given-task-told'
import { aFoldCountingEngine } from './helpers/fold-counting-engine'

/**
 * Card 1356: a link read folded every piece its giver ever gave, cold, each time. Asked with the
 * window reads' token and the ledgers rewritten since, it folds only a ledger that moved, and
 * answers what a cold read does.
 */
afterEach(() => vi.restoreAllMocks())

function aLink() {
  const f = aFilesWorkspace()
  const given = aGivenTaskTold(f)
  const sample = windowWriterSampler(f.db, () => true)
  const { engine, counted } = aFoldCountingEngine(f.file)
  const link = {
    kind: 'link-state',
    sessionId: given.giver,
    represented: [given.giver],
    nameNeeded: true,
  } as const
  const listing = () => {
    const stamp = sample({ kind: 'listing' })!
    const read = engine.read({ kind: 'listing' }) as WindowReadResult & { cacheToken: string }
    return { stamp, token: read.cacheToken }
  }
  const warm = (kept: ReturnType<typeof listing>) => {
    const query: WindowReadQuery = {
      ...link,
      reuse: {
        token: kept.token,
        changed: [...sample.changedOwners!(kept.stamp, sample({ kind: 'listing' })!)!],
      },
    }
    counted.rows = 0
    return engine.read(query)
  }
  const cold = () => {
    const fresh = new WindowReadEngine(f.file)
    try {
      return fresh.read(link)
    } finally {
      fresh.close()
    }
  }
  return { f, given, listing, warm, cold, counted }
}

it('folds no ledger again when nothing moved since the token, and answers as a cold read', () => {
  const l = aLink()
  const kept = l.listing()
  // The first read with the token keeps what it folds; the next folds nothing.
  l.warm(kept)
  const answer = l.warm(kept)
  expect(answer).toMatchObject({ kind: 'link-state', given: { value: [expect.anything()] } })
  expect(answer).toEqual(l.cold())
  expect(l.counted.rows).toBe(0)
})

it('after a holder’s piece closes, answers as a cold read', () => {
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

it('after the giver gives to a new conversation, answers as a cold read', () => {
  const l = aLink()
  const kept = l.listing()
  const holder = 'fictional-new-holder'
  l.f.store.create({
    id: holder,
    provider: 'codex',
    profileId: 'fictional-holder',
    cwd: '/fictional',
    approvalMode: 'ask',
  })
  const root = l.f.store.rootOf(holder)!
  const piece = 'fictional-new-piece'
  l.f.db
    .prepare(
      `INSERT INTO work (id, parent_id, number, owner_session_id, given_by_session_id, title, brief, created_at)
       VALUES (?, ?, 1, ?, ?, 'Fictional child', 'Fictional brief', 4)`,
    )
    .run(piece, root.piece, holder, l.given.giver)
  l.f.store.append(
    holder,
    l.f.store.nextOrdinal(holder),
    {
      type: 'work_given',
      piece,
      label: `${root.label}.1`,
      parent: root.piece,
      givenBy: l.given.giver,
      title: 'Fictional child',
      brief: 'Fictional brief',
    } as never,
    4,
  )
  const answer = l.warm(kept)
  expect(answer).toEqual(l.cold())
  if (answer.kind !== 'link-state') throw new Error('no link state')
  expect(JSON.stringify(answer.given)).toContain(piece)
})

it('after the giver gives again to a holder it already gave to, answers as a cold read', () => {
  const l = aLink()
  const kept = l.listing()
  l.warm(kept)
  const piece = 'fictional-second-piece'
  l.f.db
    .prepare(
      `INSERT INTO work (id, parent_id, number, owner_session_id, given_by_session_id, title, brief, created_at)
       VALUES (?, ?, 99, ?, ?, 'Fictional second', 'Fictional brief', 4)`,
    )
    .run(piece, l.given.parent, l.given.holder, l.given.giver)
  l.f.store.append(
    l.given.holder,
    l.f.store.nextOrdinal(l.given.holder),
    {
      type: 'work_given',
      piece,
      label: 'W1.99',
      parent: l.given.parent,
      givenBy: l.given.giver,
      title: 'Fictional second',
      brief: 'Fictional brief',
    } as never,
    4,
  )
  const answer = l.warm(kept)
  expect(answer).toEqual(l.cold())
  if (answer.kind !== 'link-state') throw new Error('no link state')
  expect(JSON.stringify(answer.given)).toContain(piece)
})
