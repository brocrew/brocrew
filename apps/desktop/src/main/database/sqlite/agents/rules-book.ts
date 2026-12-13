import type { SessionStore } from '../../../db/session-store'
import type { AgentCreationBook, AgentRulesBook } from '../../agents'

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

/** Agent creation over today's synchronous store; each command is one store call. */
export function asyncAgentCreationBook(
  store: () => Pick<SessionStore, 'createAgentIdentity' | 'writeOwnInstructions'>,
): AgentCreationBook {
  return {
    async createAgentIdentity(said, by) {
      return store().createAgentIdentity(said, by)
    },
    async writeItsFirstRules(said, at) {
      return store().writeOwnInstructions(said, at)
    },
  }
}
