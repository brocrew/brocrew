import { expect, it } from 'vitest'
import { aServiceWorld } from './helpers/a-service-world'
import {
  holdRailCountTurn,
  openRailCountConversations,
  readRailCounts,
} from './helpers/rail-count-fixture'

it('counts a pending person question and an active turn in both windows', async () => {
  const world = aServiceWorld()
  try {
    const { first, author, reviewer, secondWindow } = await openRailCountConversations(world)
    await holdRailCountTurn(world, first, author, reviewer)
    expect(await readRailCounts(first, world.window)).toEqual({ waiting: 1, working: 1 })
    expect(await readRailCounts(first, secondWindow)).toEqual({ waiting: 1, working: 1 })
  } finally {
    await world.cleanUp()
  }
})
