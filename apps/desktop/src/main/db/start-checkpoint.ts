import { closeWorkspaceDatabase } from '../storage/workspace-closing'
import { withWorkerMemory } from '../worker-memory'
import startWorker from './checkpoint.worker?nodeWorker'
import type { AppDatabase } from './connection'

/** Quit's checkpoint runs on a worker that loads only the checkpoint code. */
export function closeWorkspaceDatabaseAtQuit(database: AppDatabase): Promise<void> {
  return closeWorkspaceDatabase(database, (options) =>
    withWorkerMemory('storage', () => startWorker(options)),
  )
}
