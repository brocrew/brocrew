import type { HistoryReader } from '../../shared/recovery'
import { createSqliteRecoveryHistory } from './sqlite/evidence/history-reader'

/** Reads a restored copy and owns its connection until close completes. */
export interface RecoveryHistory extends HistoryReader {
  workingFolder(id: string): Promise<string | null>
  close(): Promise<void>
}

export function createHistoryReader(file: string): RecoveryHistory {
  return createSqliteRecoveryHistory(file)
}
