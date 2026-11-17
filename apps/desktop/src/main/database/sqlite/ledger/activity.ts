import type { AppDatabase } from '../../../db/connection'
import type { LedgerActivity } from '../../ledger'
import { createDigestWindowRead } from './digest-window-read'

export function createSqliteLedgerActivity(
  db: AppDatabase,
  activeGeneration: (sessionId: string) => number,
): LedgerActivity {
  const selectMaxOrdinal = db.prepare(
    `SELECT max(ordinal) AS max_ordinal FROM events WHERE session_id = ? AND generation = ?`,
  )
  const read = createDigestWindowRead(db, activeGeneration, (id, generation) => {
    return (
      (selectMaxOrdinal.get(id, generation) as { max_ordinal: number | null } | undefined)
        ?.max_ordinal ?? -1
    )
  })
  return asyncLedgerActivity(read)
}

export function asyncLedgerActivity(read: ReturnType<typeof createDigestWindowRead>): LedgerActivity {
  return {
    async activityWindow(from, to) {
      return read.activityWindow(from, to)
    },
    async digestWindow(from, to) {
      return read.digestWindow(from, to)
    },
  }
}
