import type { SessionStore } from '../../../db/session-store'
import type { WorkReplies } from '../../work-replies'
import { appendTheseRowsInTransaction } from './appends'

export function sqliteWorkReplies(
  store: Pick<SessionStore, 'atomically' | 'addResource' | 'append' | 'nextOrdinal'>,
): WorkReplies {
  return {
    async recordWorkReply({ at, resources, rows, onAppended }) {
      const ordinals = store.atomically(() => {
        for (const resource of resources) store.addResource(resource, at)
        return appendTheseRowsInTransaction(store, rows)
      })
      onAppended(ordinals)
      return ordinals
    },
  }
}
