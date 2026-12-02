import { afterEach, expect, it, vi } from 'vitest'
import { rowsUnreadOnce } from '../src/shared/rows-unread'
import { createSessionStore } from '../src/main/db/session-store'
import { aFilesWorkspace, aGivenTaskTold } from './helpers/a-given-task-told'
import { countFoldRows } from './helpers/fold-counting-engine'

/**
 * Card 359 D6: a given read without an unread counter keeps the folds it makes under its own key,
 * so its next read walks no piece rows. What the shared keeper holds, which turn words read at
 * hand, is left exactly as before: cold after an uncounted read, carried forward as before.
 */
afterEach(() => vi.restoreAllMocks())

function aGiverWithAHolder() {
  const f = aFilesWorkspace()
  const given = aGivenTaskTold(f)
  const counted = countFoldRows(f.db)
  // A fresh store, made after the count is in place, so nothing the fixture read is kept.
  const store = createSessionStore(f.db)
  const read = (unread?: ReturnType<typeof rowsUnreadOnce>) => {
    counted.rows = 0
    return store.piecesGivenBy(given.giver, unread)
  }
  return { f, given, store, counted, read }
}

it('an uncounted given read walks each holder once, then answers the same from its own fold', () => {
  const g = aGiverWithAHolder()
  const first = g.read()
  expect(first.map((one) => one.piece)).toEqual([g.given.id])
  expect(g.counted.rows).toBeGreaterThan(0)
  expect(g.read()).toEqual(first)
  expect(g.counted.rows).toBe(0)
  // The shared fold, read at hand for turn words, stays cold as it did.
  expect(g.store.piecesAtHand(g.given.holder)).toBeNull()
})

it('a counted read still keeps the shared fold, which an uncounted read then uses', () => {
  const g = aGiverWithAHolder()
  const counted = g.read(rowsUnreadOnce())
  expect(g.store.piecesAtHand(g.given.holder)).not.toBeNull()
  expect(g.read()).toEqual(counted)
  expect(g.counted.rows).toBe(0)
})

it('an uncounted read still carries a kept shared fold forward when the ledger grew', () => {
  const g = aGiverWithAHolder()
  g.read(rowsUnreadOnce())
  g.store.append(
    g.given.holder,
    g.store.nextOrdinal(g.given.holder),
    {
      type: 'work_status_set',
      piece: g.given.id,
      line: 'Fictional progress',
      by: g.given.holder,
    } as never,
    5,
  )
  expect(g.store.piecesAtHand(g.given.holder)).toBeNull()
  const carried = g.read()
  expect(carried).toEqual(createSessionStore(g.f.db).piecesGivenBy(g.given.giver))
  expect(carried[0]?.statusLine).toMatchObject({ text: 'Fictional progress' })
  expect(g.store.piecesAtHand(g.given.holder)).not.toBeNull()
})
