import type { LedgerScheduleReading } from '../../ledger-schedule'
import type { createScheduleLedgerRead } from './schedule-reading'

export function asyncLedgerScheduleReading(
  read: ReturnType<typeof createScheduleLedgerRead>,
): LedgerScheduleReading {
  return {
    async scheduleEvidenceRows(sessionId) {
      return read.scheduleEvidenceRows(sessionId)
    },
    async lastStatusAt(sessionId) {
      return read.lastStatusAt(sessionId)
    },
  }
}
