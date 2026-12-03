import { createMethodChangeStore } from '../../src/main/database/sqlite/agents/method-changes'
import type { MethodChangeIntent, MethodFileState } from '../../src/main/database/methods'
import type { AppDatabase } from '../../src/main/db/connection'
import { agentIdentityRowId, foldProfileName } from '../../src/shared/identity'
import type { ActedBy } from '../../src/shared/who-did-it'

/** The saved-method change journal of a database, addressed by profile name. */
export function methodChangesOf(db: AppDatabase, now: () => number) {
  const changes = createMethodChangeStore(db, now)
  const row = (profile: string): string => agentIdentityRowId(foldProfileName(profile))
  return {
    beginMethodChange: (profile: string, said: MethodChangeIntent, by: ActedBy, at: number) =>
      changes.begin(row(profile), said, by, at),
    settleMethodChange: (
      profile: string,
      id: string,
      outcome: 'done' | 'partial',
      actual: readonly MethodFileState[],
      by: ActedBy,
    ) => changes.settle(row(profile), id, outcome, actual, by),
    methodChange: (profile: string, id: string) => changes.read(row(profile), id),
    methodChanges: (profile: string, offset = 0, limit = 50) =>
      changes.list(row(profile), offset, limit),
  }
}
