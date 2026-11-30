import { REQUEST_IS_OPEN, aPersonsSince } from '../../../../shared/questions'
import { MOVE_WORDS } from '../../../../shared/move-request'
import type { SessionStore } from '../../../db/session-store'
import type { MovedRequests } from '../../moved-requests'
import type { ArchivedConversations } from '../workspace/archived'
import { appendTheseRowsInTransaction } from './appends'
import { originalMoveRequest, previousMoveDecision } from './move-reads'

export function sqliteMovedRequests(
  store: SessionStore,
  archived?: Pick<ArchivedConversations, 'has' | 'removeInTransaction'>,
): MovedRequests {
  return {
    async recordMovedRequest(move) {
      const { source, requestId, offer, by, originalOrdinal, rows, leavingTheArchive } = move
      const afterCommit: { archiveRemoval?: () => void } = {}
      const recorded = store.atomically(() => {
        if (by.who !== 'a-person') throw new Error(MOVE_WORDS.personOnly)
        const bound = store.questionsRaisedIn(source).get(requestId)?.move
        if (
          bound === undefined ||
          bound.destination !== offer.destination ||
          bound.sourceOrdinal !== offer.sourceOrdinal ||
          bound.sourceTurnId !== offer.sourceTurnId ||
          source === offer.destination
        )
          throw new Error(MOVE_WORDS.ended)
        const previous = previousMoveDecision(store, source, offer)
        if (previous !== null) return { kind: 'decided-before' as const, decision: previous }
        const question = store.routedRequestsOf(source).find((one) => one.requestId === requestId)
        if (
          question === undefined ||
          !REQUEST_IS_OPEN[question.state] ||
          aPersonsSince(question) === null
        )
          throw new Error(MOVE_WORDS.ended)
        const original = originalMoveRequest(
          store,
          source,
          offer.sourceTurnId ?? offer.sourceOrdinal,
        )
        if (original === null || original.ordinal !== originalOrdinal)
          throw new Error(MOVE_WORDS.noOriginal)
        const removedFromTheArchive = archived?.has(offer.destination) === true
        const ordinals = appendTheseRowsInTransaction(
          store,
          removedFromTheArchive ? [...rows, ...leavingTheArchive] : rows,
        )
        if (removedFromTheArchive)
          afterCommit.archiveRemoval = archived!.removeInTransaction([offer.destination])
        return { kind: 'recorded' as const, ordinals, removedFromTheArchive }
      })
      afterCommit.archiveRemoval?.()
      if (recorded.kind === 'recorded') move.onAppended(recorded.ordinals)
      return recorded
    },
  }
}
