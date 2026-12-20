import { railFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import type { RailRow } from '../../src/renderer/src/composables/useRailRows'
import type { ListedConversation } from '../../src/renderer/src/lib/conversation-list'

/**
 * What the phone's shell writes from the Mac's list, as the Mac's rail does: `rows` listed, and
 * `open` as the agents open, `working` ones working and the rest idle.
 */
export function phoneAgentsOpen(
  rows: readonly RailRow[],
  open: readonly RailRow[] = rows,
  working: (row: RailRow) => boolean = () => true,
): void {
  railFacts().update({
    listedConversations: rows as unknown as readonly ListedConversation[],
    runningConversations: open.map((row) => ({
      sessionId: row.sessionId,
      provider: 'claude' as const,
      connectionId: null,
      state: { is: working(row) ? 'active' : 'idle' } as never,
    })),
  })
}

/** Nothing listed: what the phone's shell leaves when it goes. */
export function noPhoneList(): void {
  railFacts().clear()
}
