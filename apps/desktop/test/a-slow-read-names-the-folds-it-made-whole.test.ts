import { expect, it } from 'vitest'
import type { WindowReadResult } from '../src/main/database/window-read-protocol'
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
  return { ...f, conversations, holder: given.holder }
}

const tokenOf = (result: WindowReadResult) => (result as { cacheToken: string }).cacheToken

it('names the folds a read made whole, and none it kept or carried forward', () => {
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

  const warm = (changed: string[]) =>
    engine.read({ kind: 'listing', reuse: { token, changed, touched: changed } })
  warm([])
  expect(engine.wholeFoldsMade()).toBeUndefined()

  // A ledger named as changed is folded whole again, routes among its folds.
  warm([f.holder])
  const again = engine.wholeFoldsMade()
  expect(again?.top.map(([, sessionId]) => sessionId)).toEqual(again?.top.map(() => f.holder))
  expect(again?.top.map(([kind]) => kind)).toContain('routes')
  expect(again?.ms).toBeGreaterThanOrEqual(0)

  // An append is carried forward.
  f.status(f.holder, 'idle')
  warm([])
  expect(engine.wholeFoldsMade()).toBeUndefined()
})
