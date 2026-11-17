import type { SessionStore } from '../../../db/session-store'
import type { LedgerAttachments } from '../../ledger'
import { materializeHistoryPage, type HistoryPageReads } from './history-pages'

export function createSqliteAttachments(
  read: HistoryPageReads & Pick<SessionStore, 'findLive'>,
): LedgerAttachments {
  return {
    async read(sessionId, options, seed) {
      const row = read.findLive(sessionId)
      if (row === null) return { kind: 'missing' }
      return {
        kind: 'recorded',
        row,
        history: materializeHistoryPage(read, sessionId, options, seed),
      }
    },
  }
}
