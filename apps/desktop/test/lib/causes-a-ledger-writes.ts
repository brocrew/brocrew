import { TASK_STALL_CAUSES } from '../../src/shared/task-contracts'

/** Every cause but a removed server, which no row writes: it is read from the connection. */
export const CAUSES_A_LEDGER_WRITES = TASK_STALL_CAUSES.filter(
  (cause) => cause !== 'server_removed',
)
