import { TASK_STALL_CAUSES } from '../../src/shared/task-contracts'

/** Every cause but a removed server, which no row writes: it is read from the connection. */
export const CAUSES_A_LEDGER_WRITES = TASK_STALL_CAUSES.filter(
  (cause) => cause !== 'server_removed',
)

/** The row that names a piece as one a restart stalled, saying so where it was cut off in a row. */
export const aRestartRow = (piece: string, cause: 'app_restarted' | 'cut_off_in_a_row') => ({
  type: 'work_restarted' as const,
  pieces: [piece],
  ...(cause === 'cut_off_in_a_row' ? { inARow: true as const } : {}),
})
