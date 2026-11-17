export interface ScheduleEvidenceRead {
  readonly rows: readonly ScheduleEvidenceRow[]
  readonly cut: boolean
}

export interface ScheduleEvidenceRow {
  readonly ordinal: number
  readonly at: number
  readonly rowType: string
  readonly payload: unknown
}

export interface LedgerScheduleReading {
  scheduleEvidenceRows(sessionId: string): Promise<ScheduleEvidenceRead>
  lastStatusAt(sessionId: string): Promise<number | null>
}
