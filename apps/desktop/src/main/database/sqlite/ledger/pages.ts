import type { SessionStore } from '../../../db/session-store'
import type { LedgerPages } from '../../ledger'

export function createSqliteLedgerPages(store: Pick<SessionStore, 'eventsFrom'>): LedgerPages {
  return {
    async eventsFrom(sessionId, fromOrdinal, limit) {
      return store.eventsFrom(sessionId, fromOrdinal, limit)
    },
  }
}
