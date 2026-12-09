import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aGiverAndHelper, type AServiceWorld } from './helpers/a-service-world'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'

/**
 * Card 91 · the stalled and stopped rows name each conversation once per answer, and a rename shows in the next answer.
 */
describe('each queue answer names a conversation once', () => {
  let world: AServiceWorld
  let host: RuntimeHost
  const composed = () => {
    const fresh = host as unknown as Record<string, () => { rows: Record<string, unknown>[] }>
    return [
      fresh.stalledWorkForAPersonComposed!.call(host).rows,
      fresh.stoppedWorkForAPersonComposed!.call(host).rows,
    ]
  }

  beforeEach(async () => {
    ;({ world, host } = await aGiverAndHelper())
    const walk = (rows: object[]) => ({ walk: 'complete', ledgers: 1, rowsUnread: 0, rows })
    const stalled = ['p1', 'p2'].map((piece) => ({
      piece,
      label: piece,
      title: null,
      owner: 'worker',
      giver: 'boss',
      state: 'stalled',
      stalledBecause: 'turn_interrupted',
      stalledBy: null,
      stalledAt: 1,
    }))
    vi.spyOn(world.store, 'stalledWorkNobodyWasToldAbout').mockReturnValue(walk(stalled) as never)
    vi.spyOn(world.store, 'stalledWorkItsGiverWasToldAbout').mockReturnValue(walk(stalled) as never)
    vi.spyOn(world.store, 'lastAskToStop').mockReturnValue({ by: 'a-person', at: 1 } as never)
    vi.spyOn(world.store, 'whenAPersonLastWrote').mockReturnValue(null)
    const stopped = host as unknown as { itsHolderIsStopped: () => boolean }
    vi.spyOn(stopped, 'itsHolderIsStopped').mockReturnValue(true)
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await world.cleanUp()
  })

  it('names each conversation once in each answer', () => {
    const named = vi.spyOn(host, 'whatToCallTheConversation').mockImplementation((id) => `N-${id}`)
    const [stalled, stopped] = composed()
    expect(stalled!.map((row) => [row.ownerName, row.giverName])).toEqual([
      ['N-worker', 'N-boss'],
      ['N-worker', 'N-boss'],
    ])
    expect(stopped!.map((row) => [row.holderName, row.giverName])).toEqual([
      ['N-worker', 'N-boss'],
      ['N-worker', 'N-boss'],
    ])
    // Two for the stalled answer, two for the stopped one.
    expect(named.mock.calls.map(([id]) => id)).toEqual(['worker', 'boss', 'worker', 'boss'])
  })

  it('a rename shows in the next answer', () => {
    const name = vi.spyOn(host, 'whatToCallTheConversation').mockReturnValue('Ana')
    composed()
    name.mockReturnValue('Bea')
    const [stalled, stopped] = composed()
    expect(stalled![0]!.ownerName).toBe('Bea')
    expect(stopped![0]!.holderName).toBe('Bea')
  })
})
