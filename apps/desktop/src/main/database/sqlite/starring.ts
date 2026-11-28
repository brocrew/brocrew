import type { SessionStore } from '../../db/session-store'
import { libraryProviderId } from '../../../shared/runtime-ipc-parts/library-vocabulary'
import type { StarredConversations } from '../starred-conversations'

/** Starring over today's synchronous store: its reads and its write run in one step. */
export function asyncStarredConversations(
  store: Pick<SessionStore, 'findByProviderRef' | 'recordedOne' | 'setStarredLibraryId'>,
): StarredConversations {
  return {
    async starConversation({ target, starred }) {
      let id: string
      let previousId: string | undefined
      if ('recordId' in target) {
        const row = store.recordedOne(target.recordId)
        if (row === null && starred) return false
        if (row?.providerSessionId != null) {
          id = libraryProviderId(row.provider, row.providerSessionId)
          previousId = row.sessionId
        } else {
          id = target.recordId
        }
      } else {
        id = libraryProviderId(target.provider, target.providerSessionId)
        const recordId = store.findByProviderRef(target.provider, target.providerSessionId)
        if (recordId !== null) {
          const row = store.recordedOne(recordId)
          if (
            row?.provider === target.provider &&
            row.providerSessionId === target.providerSessionId
          ) {
            previousId = recordId
          }
        }
      }
      return store.setStarredLibraryId(id, starred, previousId === id ? undefined : previousId)
    },
  }
}
