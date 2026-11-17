import type { LedgerScheduleReading, ScheduleEvidenceRead } from '../../ledger-schedule'

export function asyncLedgerScheduleReading(read: {
  scheduleEvidenceRows(sessionId: string): ScheduleEvidenceRead
  lastStatusAt(sessionId: string): number | null
}): LedgerScheduleReading {
  return {
    async scheduleEvidenceRows(sessionId) {
      return read.scheduleEvidenceRows(sessionId)
    },
    async lastStatusAt(sessionId) {
      return read.lastStatusAt(sessionId)
    },
  }
}
