import { THE_APP_DID_IT } from '../../../../shared/who-did-it'
import type { AppDatabase } from '../../../db/connection'
import { createMemoryAmendmentObserver } from '../../../db/memory-recovery'
import type { SessionStore } from '../../../db/session-store'
import type { MemoryAmendmentJournal } from '../../knowledge'

export function createSqliteMemoryAmendmentJournal(
  store: Pick<SessionStore, Exclude<keyof MemoryAmendmentJournal, 'reconcileMemoryAmendment'>>,
  db: AppDatabase,
  now: () => number,
): MemoryAmendmentJournal {
  const observer = createMemoryAmendmentObserver(db, now)
  return {
    async memoryAmendmentsOf(profile) {
      return store.memoryAmendmentsOf(profile)
    },
    async beginMemoryAmendment(said, at) {
      return store.beginMemoryAmendment(said, at)
    },
    async settleMemoryAmendment(profile, id, actual, by) {
      return store.settleMemoryAmendment(profile, id, actual, by)
    },
    async reconcileMemoryAmendment(identity, id, actual) {
      return observer.reconcile(identity, id, actual, THE_APP_DID_IT)
    },
    async hasPendingMemoryAmendment(profile) {
      return store.hasPendingMemoryAmendment(profile)
    },
    async memoryAmendment(profile, id) {
      return store.memoryAmendment(profile, id)
    },
  }
}
