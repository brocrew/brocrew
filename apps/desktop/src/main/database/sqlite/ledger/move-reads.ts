import type { MoveOffer, MoveRequestAck } from '../../../../shared/move-contracts'
import type { UserTurnEvent } from '../../../../shared/human-answer-contracts'
import { TURN_ATTRIBUTION_KEYS } from '../../../../shared/runtime-ipc'
import type { PersistedEvent, SessionStore } from '../../../db/session-store'

/**
 * The reads a person's Move decides on, kept with the command that writes it so they run inside its
 * transaction, and used as they are by the host that composes the Move.
 */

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
    (typeof event.movedFrom?.personRequest?.text !== 'string' &&
      TURN_ATTRIBUTION_KEYS.some((key) => key !== 'movedFrom' && event[key] !== undefined))
  )
    return null
  return row as PersistedEvent & { event: UserTurnEvent }
}

export function moveOffersForTurn(
  store: SessionStore,
  source: string,
  offered: MoveOffer,
): string[] {
  const original = originalMoveRequest(store, source, offered.sourceTurnId ?? offered.sourceOrdinal)
  if (original === null) return []
  const offers: string[] = []
  for (const [id, question] of store.questionsRaisedIn(source)) {
    const move = question.move
    if (move === undefined) continue
    const sameTurn =
      move.sourceTurnId !== undefined && offered.sourceTurnId !== undefined
        ? move.sourceTurnId === offered.sourceTurnId
        : (move.sourceOrdinal ?? originalMoveRequest(store, source, move.sourceTurnId)?.ordinal) ===
          original.ordinal
    if (sameTurn) offers.push(id)
  }
  return offers
}

export type MoveDecision = Exclude<MoveRequestAck, { outcome: 'refused' }>

export function previousMoveDecision(
  store: SessionStore,
  source: string,
  offer: MoveOffer,
): MoveDecision | null {
  for (const id of moveOffersForTurn(store, source, offer)) {
    const decision = store.theDecisionOn(source, id)
    if (decision?.by?.who !== 'a-person') continue
    if (decision.movedTo !== undefined) return { outcome: 'moved', ...decision.movedTo }
    if (decision.outcome === 'answered') return { outcome: 'here' }
  }
  return null
}
