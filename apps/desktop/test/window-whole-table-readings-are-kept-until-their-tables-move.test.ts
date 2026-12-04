import { expect, it } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { windowFoldCache } from '../src/main/db/window-fold-cache'
import { readWindowWork, type WholeTableReadings } from '../src/main/database/window-work-reading'
import { endedWindowWork } from './helpers/ended-window-work'

// Card 359: a window read keeps what it derives from the whole work table and every routing while
// neither table moved, and reads them again, with the same answer a fresh read gives, once one does.
it('keeps the whole-table readings until a piece is given, then answers as a fresh read does', () => {
  const w = endedWindowWork()
  w.seed('closed')
  const snapshot = () =>
    createSessionStore(
      w.db,
      () => w.clock,
      undefined,
      Math.random,
      undefined,
      true,
      windowFoldCache(0),
    )
  const kept: WholeTableReadings = {}
  const first = readWindowWork(w.db, snapshot(), false, new Map(), kept)
  const work = kept.work
  const routed = kept.routed
  expect(work?.pairs.length).toBeGreaterThan(0)

  const again = readWindowWork(w.db, snapshot(), false, new Map(), kept)
  expect(kept.work, 'nothing moved: the same readings are used again').toBe(work)
  expect(kept.routed).toBe(routed)
  expect(again.namesUnder.map(([owner, piece]) => [owner, piece])).toEqual(
    first.namesUnder.map(([owner, piece]) => [owner, piece]),
  )

  w.create('holder-new')
  w.give('holder-new')
  const moved = readWindowWork(w.db, snapshot(), false, new Map(), kept)
  const fresh = readWindowWork(w.db, snapshot())
  expect(kept.work, 'a given piece moves the work table').not.toBe(work)
  const pairs = (reading: typeof moved) =>
    reading.namesUnder.map(([owner, piece]) => `${owner} ${piece}`).sort()
  expect(pairs(moved)).toEqual(pairs(fresh))
  expect(pairs(moved)).toContain('holder-new holder-new-piece')
  expect(moved.routedTo).toEqual(fresh.routedTo)
})
