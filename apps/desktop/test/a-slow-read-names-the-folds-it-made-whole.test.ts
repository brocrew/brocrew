import { expect, it, vi } from 'vitest'
import type { WindowReadResult } from '../src/main/database/window-read-protocol'
import { windowFoldCache } from '../src/main/db/window-fold-cache'
import { aFilesWorkspace, aGivenTaskTold } from './helpers/a-given-task-told'
import { aFoldCountingEngine } from './helpers/fold-counting-engine'

/**
 * A window read says which ledgers it folded whole rather than kept or carried forward, so a slow
 * read's timing line can name the conversation and fold kind that took the time (card 1632).
 */
function fixture() {
  const f = aFilesWorkspace()
  const conversations = (
    f.db.prepare('SELECT id FROM provider_session ORDER BY id').all() as { id: string }[]
  ).map((row) => row.id)
  for (const id of conversations) f.status(id, 'working')
  const given = aGivenTaskTold(f)
  f.status(given.holder, 'working')
  // The holder asks the person something, so the listing folds its routes.
  f.store.append(
    given.holder,
    f.store.nextOrdinal(given.holder),
    { type: 'request_routed', requestId: 'req_fictional', to: 'a-person', parent: null } as never,
    3,
  )
  return { ...f, conversations, holder: given.holder }
}

const tokenOf = (result: WindowReadResult) => (result as { cacheToken: string }).cacheToken

it('sums what a read folded whole, with the three longest by kind and conversation', () => {
  const f = fixture()
  const { engine } = aFoldCountingEngine(f.file)

  const token = tokenOf(engine.read({ kind: 'listing' }))
  const cold = engine.wholeFoldsMade()
  expect(cold?.folds).toBeGreaterThanOrEqual(f.conversations.length)
  expect(cold?.top).toHaveLength(3)
  for (const [kind, sessionId, ms] of cold?.top ?? []) {
    expect(kind).toMatch(/^[a-z-]+$/)
    expect(f.conversations).toContain(sessionId)
    expect(ms).toBeGreaterThanOrEqual(0)
  }
  expect(cold?.ms).toBeGreaterThanOrEqual(Math.max(...(cold?.top ?? []).map(([, , ms]) => ms)))

  engine.read({ kind: 'listing', reuse: { token, changed: [], touched: [] } })
  expect(engine.wholeFoldsMade()).toBeUndefined()
})

it('notes each fold made whole, routes included, and none kept or carried forward', () => {
  const f = fixture()
  const { engine } = aFoldCountingEngine(f.file)
  const noted = vi.fn<(kind: string, sessionId: string, ms: number) => void>()
  Object.assign(engine, { answers: windowFoldCache(undefined, noted) })

  const token = tokenOf(engine.read({ kind: 'listing' }))
  expect(noted).toHaveBeenCalled()
  const warm = (changed: string[]) => {
    noted.mockClear()
    engine.read({ kind: 'listing', reuse: { token, changed, touched: changed } })
    return noted.mock.calls
  }
  expect(warm([])).toEqual([])

  // A ledger named as changed is folded whole again, its routes among its folds.
  const again = warm([f.holder])
  expect(again.map(([, sessionId]) => sessionId)).toEqual(again.map(() => f.holder))
  expect(again.map(([kind]) => kind)).toContain('routes')

  // An appended row is carried forward.
  f.status(f.holder, 'idle')
  expect(warm([])).toEqual([])
})
