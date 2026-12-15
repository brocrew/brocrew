import type { PendingCard } from '../../../shared/question-contracts'
import type { SessionStore } from '../../db/session-store'
import { onItsWayOut, type SessionSlot } from './session-slot'

/**
 * Every card a running conversation waits on now, whichever window holds it, for a client that has
 * no transcript of it.
 */
export function pendingCardsIn(
  slots: Iterable<readonly [string, SessionSlot]>,
  store: Pick<SessionStore, 'routedRequestsOf'>,
): PendingCard[] {
  const cards: PendingCard[] = []
  for (const [sessionId, slot] of slots) {
    const session = slot.session
    if (session === null || session.openCards.size === 0 || onItsWayOut(slot)) continue
    const routed = new Set(store.routedRequestsOf(sessionId).map((one) => one.requestId))
    for (const [requestId, { asked, at, ordinal }] of session.openCards) {
      cards.push({
        sessionId,
        asked,
        at,
        ordinal,
        provider: session.provider,
        profileId: session.profileId,
        cwd: session.cwd,
        hasACommander: slot.commandedBy !== null,
        ...(routed.has(requestId) ? { routed: true as const } : {}),
      })
    }
  }
  return cards
}
