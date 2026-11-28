import type { SessionStore } from '../../../db/session-store'
import type { AgentRulesBook } from '../../agents'

/** An agent's standing rules over today's synchronous store. */
export function asyncAgentRulesBook(
  store: () => Pick<SessionStore, 'markInstructionsSeen'>,
): AgentRulesBook {
  return {
    async markInstructionsSeen(profileSlug, version, by) {
      return store().markInstructionsSeen(profileSlug, version, by)
    },
  }
}
