import type { AppDatabase } from '../../db/connection'
import type { WorkspaceCounts, WorkspaceFactsReader } from '../contracts'

/** Borrows the workspace connection; its existing owner still closes it. */
export function createSqliteWorkspaceFacts(database: AppDatabase): WorkspaceFactsReader {
  function migrationCount(): number | null {
    try {
      const statement = database.prepare('SELECT count(*) AS c FROM __drizzle_migrations')
      const row = statement.get() as { c: number } | undefined
      return row?.c ?? null
    } catch {
      return null
    }
  }

  return {
    async migrationCount() {
      return migrationCount()
    },
    async counts(): Promise<WorkspaceCounts> {
      const migrationsApplied = migrationCount()
      const sessions = database.prepare('SELECT count(*) AS c FROM provider_session').get() as {
        c: number
      }
      return { migrationsApplied, providerSessionCount: sessions.c }
    },
  }
}
