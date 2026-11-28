import type { SetStarredConversation } from '../../shared/runtime-ipc'

/** The conversations a person starred, as awaited named commands (card 327). */
export interface StarredConversations {
  /**
   * Star or unstar one conversation under its Library id, and drop the star its record held under
   * its own id. What the target resolves to is read inside the same transaction. `true` when the
   * starred list changed.
   */
  starConversation(said: SetStarredConversation): Promise<boolean>
}
