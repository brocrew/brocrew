import type { SessionStore } from '../../../db/session-store'
import type { LedgerWorkerReading, WorkerTerminalFact } from '../../ledger-workers'

export function createSqliteWorkerTerminalReader(
  store: Pick<SessionStore, 'workerInItsPlace'>,
): LedgerWorkerReading {
  return {
    async workerTerminals(births) {
      return births.map((birth): WorkerTerminalFact => {
        try {
          return { birth, status: 'complete', terminal: store.workerInItsPlace(birth) }
        } catch (cause) {
          return { birth, status: 'failed', cause }
        }
      })
    },
  }
}
