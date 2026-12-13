import { afterEach, beforeEach, expect, vi } from 'vitest'
import { type GiveOutcome, type RuntimeHost } from '../../src/main/runtime/runtime-host'
import {
  aServiceWorld,
  acceptedGive as accepted,
  openServiceAndTwoCallers,
  type AServiceWorld,
} from './a-service-world'

/**
 * The service world and helpers the `a-service-queues-its-work` files share, split from one file of
 * 1,174 lines. Each file calls `installServiceQueuesFixture()` inside its describe; no case assigns `world`.
 */
export let world: AServiceWorld

export const refusedAs = (outcome: GiveOutcome): string => {
  if (outcome.ok) throw new Error(`given, to ${outcome.owner}`)
  return outcome.refusal.rail
}
export const aServiceAndTwoCallers = () => openServiceAndTwoCallers(world)

/** Until `piece` at `service` has been handed over: open, and no longer waiting. */
export const handedOver = async (service: string, piece: string): Promise<void> => {
  await vi.waitFor(() => {
    const row = world.store.piecesOwnedBy(service).find((one) => one.piece === piece)
    expect(row?.state).not.toBe('waiting')
  })
}
/**
 * `caller` gives the service a piece and the service starts on it, so every piece given after it
 * queues behind it: its turn waits on a person's approval, and it stays on that piece.
 */
export const aServiceAtWork = async (
  host: RuntimeHost,
  caller: string,
): Promise<Extract<GiveOutcome, { ok: true }>> => {
  const busy = accepted(await world.gives(host, caller, 'browser-driver', { title: 'Busy' }))
  await handedOver(busy.owner, busy.piece)
  await vi.waitFor(() => {
    expect(world.ledger(busy.owner).some((row) => row.type === 'permission_request')).toBe(true)
  })
  return busy
}

/** The hooks every split file needs, registered inside its describe by its own call. */
export function installServiceQueuesFixture(): void {
  beforeEach(() => {
    world = aServiceWorld()
  })

  afterEach(async () => {
    await world.cleanUp()
  })
}
