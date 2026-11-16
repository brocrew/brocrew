import type { RecoveryHistory } from './contracts'
import { createSqliteRecoveryHistory } from './sqlite/evidence/history-reader'

export type { RecoveryHistory } from './contracts'

export function createHistoryReader(file: string): RecoveryHistory {
  return createSqliteRecoveryHistory(file)
}
