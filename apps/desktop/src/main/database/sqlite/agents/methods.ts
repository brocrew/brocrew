import type { AgentMethods } from '../../methods'
import type { AppDatabase } from '../../../db/connection'
import { agentIdentityRowId, foldProfileName } from './identity'
import { createMethodChangeStore } from './method-changes'

export function createSqliteAgentMethods(database: AppDatabase, now: () => number): AgentMethods {
  const changes = createMethodChangeStore(database, now)
  const identity = (profile: string) => agentIdentityRowId(foldProfileName(profile))
  return {
    async hasPendingMethodChange(profile) {
      return changes.hasPending(identity(profile))
    },
    async beginMethodChange(profile, said, by, at) {
      return changes.begin(identity(profile), said, by, at)
    },
    async settleMethodChange(profile, id, outcome, actual, by) {
      return changes.settle(identity(profile), id, outcome, actual, by)
    },
    async methodChange(profile, id) {
      return changes.read(identity(profile), id)
    },
    async methodChanges(profile, offset = 0, limit = 50) {
      return changes.list(identity(profile), offset, limit)
    },
  }
}
