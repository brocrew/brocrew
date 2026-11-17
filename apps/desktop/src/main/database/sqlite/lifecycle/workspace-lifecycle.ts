import type { EventRetention, WorkspaceLifecycle } from '../../lifecycle'
import type { AppDatabase } from './connection'
import { closeDatabase } from './close-database'
import { applyMigrations } from './migrate'

export interface SqliteWorkspaceResources {
  startEventRetention(): EventRetention
  drainReaders(): Promise<void>
}

/** Final saves are admitted and completed before this owner's close. */
export function createSqliteWorkspaceLifecycle(
  database: AppDatabase,
  resources: SqliteWorkspaceResources,
): WorkspaceLifecycle {
  let retention: EventRetention | undefined
  return {
    async applyMigrations(migrationsFolder) {
      applyMigrations(database, migrationsFolder)
    },
    async startEventRetention() {
      return (retention ??= resources.startEventRetention())
    },
    async close() {
      await retention?.stop()
      await resources.drainReaders()
      closeDatabase(database)
    },
  }
}
