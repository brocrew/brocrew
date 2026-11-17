import type { UserTurnEvent } from '../../shared/human-answer-contracts'
import type { SessionStore, PersistedEvent } from '../db/session-store'
import { TURN_ATTRIBUTION_KEYS } from '../../shared/runtime-ipc'

export function originalMoveRequest(
  store: SessionStore,
  sessionId: string,
  turn?: string | number,
): (PersistedEvent & { event: UserTurnEvent }) | null {
  const conversation = store.recordedOne(sessionId)
  if (conversation === null || conversation.foundInUserHome || conversation.restoredFromBundle)
    return null
  const row =
    typeof turn === 'string'
      ? store.recordedTurnMessage(sessionId, turn)
      : turn === undefined
        ? (store.newestOfType?.(sessionId, 'user_turn') ?? null)
        : (store.eventsFrom(sessionId, turn, 1)[0] ?? null)
  if (
    row === null ||
    row.event.type !== 'user_turn' ||
    (typeof turn === 'number' && row.ordinal !== turn)
  )
    return null
  const event = row.event
  if (
    event.parts !== undefined ||
    TURN_ATTRIBUTION_KEYS.some((key) => key !== 'movedFrom' && event[key] !== undefined)
  )
    return null
  return row as PersistedEvent & { event: UserTurnEvent }
}
