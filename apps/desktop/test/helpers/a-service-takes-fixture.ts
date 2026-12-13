import type { PieceRow } from '../../src/shared/task-contracts'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import { aServiceWorld, aServiceAndCaller, type AServiceWorld } from './a-service-world'

/**
 * The service world and helpers the `a-service-takes-one-piece-at-a-time` files share, split from one
 * file of 1,100 lines. Each file calls `installServiceTakesFixture()` inside its describe; no case assigns `world`.
 */
export let world: AServiceWorld

export const aServiceAndACaller = (opts: { auto?: boolean } = {}) => aServiceAndCaller(world, opts)
export const piecesOf = (service: string): readonly PieceRow[] => world.store.piecesOwnedBy(service)
export const stateOf = (service: string, piece: string): string | undefined =>
  piecesOf(service).find((one) => one.piece === piece)?.state
export const handedOver = async (service: string, piece: string): Promise<void> => {
  await vi.waitFor(() => {
    expect(stateOf(service, piece)).not.toBe('waiting')
  })
}
/** The pieces whose briefs went to `service`, in the order they went. */
export const handedOverIn = (service: string): readonly string[] => {
  const rows = world.ledger(service)
  const pieceOf = new Map<string, string>()
  for (const row of rows) {
    if (row.type === 'work_given' && row.messageId !== undefined) {
      pieceOf.set(row.messageId, row.piece)
    }
  }
  return rows.flatMap((row) => {
    if (row.type !== 'message_unqueued' || row.reason !== 'sent') return []
    const piece = row.messageId === undefined ? undefined : pieceOf.get(row.messageId)
    return piece === undefined ? [] : [piece]
  })
}

/** Provider turns for briefs and person words, excluding separately recorded app reminders. */
export const sentWithoutReminders = (service: string): typeof world.sent => {
  const reminders = new Set(
    world
      .ledger(service)
      .flatMap((row) =>
        row.type === 'user_turn' && row.appNotice === 'a-work-wait-needs-attention'
          ? [row.sent ?? row.text]
          : [],
      ),
  )
  return world.sent.filter((turn) => turn.as === 'browser-driver' && !reminders.has(turn.words))
}

/** The hooks every split file needs, registered inside its describe by its own call. */
export function installServiceTakesFixture(): void {
  beforeEach(() => {
    world = aServiceWorld()
  })

  afterEach(async () => {
    await world.cleanUp()
  })
}
