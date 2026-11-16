import type { SessionStore } from '../../../db/session-store'
import type { AgentKnowledge } from '../../knowledge'

export function createSqliteAgentKnowledge(
  store: Pick<
    SessionStore,
    | 'ownInstructionsOf'
    | 'configuredLayerFor'
    | 'writeOwnInstructions'
    | 'undoOwnInstructions'
    | 'instructionUnread'
    | 'markInstructionsSeen'
    | 'memoryAmendmentsOf'
    | 'writeMemoryAmendment'
    | 'beginMemoryAmendment'
    | 'settleMemoryAmendment'
    | 'hasPendingMemoryAmendment'
    | 'memoryAmendment'
  >,
): AgentKnowledge {
  return {
    async ownInstructionsOf(profile) {
      return store.ownInstructionsOf(profile)
    },
    async configuredLayerFor(profile) {
      return store.configuredLayerFor(profile)
    },
    async writeOwnInstructions(said, at) {
      return store.writeOwnInstructions(said, at)
    },
    async undoOwnInstructions(profile, expectedVersion, by, at) {
      return store.undoOwnInstructions(profile, expectedVersion, by, at)
    },
    async instructionUnread(profile) {
      return store.instructionUnread(profile)
    },
    async markInstructionsSeen(profile, version, by) {
      return store.markInstructionsSeen(profile, version, by)
    },
    async memoryAmendmentsOf(profile) {
      return store.memoryAmendmentsOf(profile)
    },
    async writeMemoryAmendment(said, at) {
      return store.writeMemoryAmendment(said, at)
    },
    async beginMemoryAmendment(said, at) {
      return store.beginMemoryAmendment(said, at)
    },
    async settleMemoryAmendment(profile, id, actual, by) {
      return store.settleMemoryAmendment(profile, id, actual, by)
    },
    async hasPendingMemoryAmendment(profile) {
      return store.hasPendingMemoryAmendment(profile)
    },
    async memoryAmendment(profile, id) {
      return store.memoryAmendment(profile, id)
    },
  }
}
