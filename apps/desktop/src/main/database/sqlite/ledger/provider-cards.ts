import type { SessionStore } from '../../../db/session-store'
import { rowsUnreadOnce } from '../../../db/rows-unread'
import { REQUEST_IS_OPEN } from '../../../../shared/questions'
import type { LedgerCardReading } from '../../ledger-cards'

export function createSqliteProviderCards(
  store: Pick<SessionStore, 'routedRequestsOf' | 'questionsRaisedIn'>,
): LedgerCardReading {
  return {
    async providerCardIsOpen(conversation, lifeSince) {
      const unread = rowsUnreadOnce()
      const open = store
        .routedRequestsOf(conversation, unread)
        .filter((one) => REQUEST_IS_OPEN[one.state] && one.at >= lifeSince)
      if (open.length > 0) {
        const asked = store.questionsRaisedIn(conversation, unread)
        if (open.some((one) => asked.get(one.requestId)?.raisedBy !== 'this-app')) return true
      }
      return unread.count > 0 || unread.ledgersSkipped > 0
    },
  }
}
