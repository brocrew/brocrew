import type { PersistedEventInfo } from '../../src/shared/conversation-events'
import { routedRequestsFold } from '../../src/shared/questions'

export function deriveRoutedRequests(askedBy: string, entries: Iterable<PersistedEventInfo>) {
  const fold = routedRequestsFold(askedBy)
  for (const entry of entries) fold.add(entry)
  return fold.answer()
}
