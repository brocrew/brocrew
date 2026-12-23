import { expect, it, vi } from 'vitest'
import { readWindowWork } from '../src/main/database/window-work-reading'
import { createSessionStore } from '../src/main/db/session-store'
import { aFilesWorkspace, aGivenTaskTold } from './helpers/a-given-task-told'

/**
 * The window's work read already keeps who was given work while the work table's stamp is
 * unchanged, and hands it to the stalled-work walks; they no longer ask the work table again, and
 * walk the same conversations in the same order.
 */
const OWNERS_STATEMENT =
  'SELECT DISTINCT owner_session_id AS id FROM work WHERE given_by_session_id IS NOT NULL'

it('walks the same conversations in the same order, without asking the work table for them', () => {
  const f = aFilesWorkspace()
  aGivenTaskTold(f)
  const owners = (
    f.db.prepare(`${OWNERS_STATEMENT} ORDER BY owner_session_id`).all() as { id: string }[]
  ).map(({ id }) => id)
  expect(owners.length).toBeGreaterThan(0)

  const asked = vi.spyOn(f.db, 'prepare')
  const store = createSessionStore(f.db)
  const statement = asked.mock.results
    .map(({ value }) => value as { source: string; all: (...a: unknown[]) => unknown })
    .find((one) => typeof one?.source === 'string' && one.source.includes(OWNERS_STATEMENT))!
  const runs = vi.spyOn(statement, 'all')

  const own = store.stalledWorkNobodyWasToldAbout()
  expect(runs).toHaveBeenCalledTimes(1)
  expect(own.ledgers).toBe(owners.length)

  runs.mockClear()
  const handed = store.stalledWorkNobodyWasToldAbout(undefined, undefined, {
    ownedBy: () => [],
    givenBy: () => [],
    ownersOfGivenWork: owners,
  })
  expect(runs).not.toHaveBeenCalled()
  expect(handed.ledgers).toBe(own.ledgers)

  // The window's own read hands the owners over, so neither walk asks the work table.
  const window = readWindowWork(f.db, store)
  expect(runs).not.toHaveBeenCalled()
  expect(window.queue).toBeDefined()
})
