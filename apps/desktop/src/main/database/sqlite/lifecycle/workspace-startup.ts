import type { BuildMigration } from '../../../recovery/database-facts'
import { WorkspaceUnavailable, type ExistingWorkspace } from '../../../workspace-startup'
import { openDatabase, type AppDatabase } from './connection'
import { openOrRefuse } from '../../../db/newer-database'
import { applyMigrations } from './migrate'
import { importWorkspaceBooks } from '../workspace/legacy-import'

export class MigrationFailed extends Error {}

interface WorkspaceAdmission {
  file: string
  folder: string
  build: readonly BuildMigration[]
  existing: Pick<ExistingWorkspace, 'assertDatabase'> | undefined
}

export function openAdmittedWorkspace(options: WorkspaceAdmission): AppDatabase {
  const database = (() => {
    try {
      return openDatabase(options.file, options.existing ? { fileMustExist: true } : undefined)
    } catch (error) {
      options.existing?.assertDatabase()
      if (options.existing) throw new WorkspaceUnavailable(options.file, error)
      throw error
    }
  })()
  openOrRefuse(database, options.build, { folder: options.folder })
  return database
}

export function prepareSqliteWorkspace(
  options: WorkspaceAdmission & { migrationsFolder: string },
  trace: WorkspaceMigrationTrace,
): AppDatabase {
  const database = openAdmittedWorkspace(options)
  migrateAdmittedWorkspace(database, options.migrationsFolder, trace)
  importWorkspaceBooks(database, options.folder)
  return database
}

export interface WorkspaceMigrationTrace {
  beginMigration(): (error?: unknown) => void
  timeMigration(run: () => void): void
}

export function migrateAdmittedWorkspace(
  database: AppDatabase,
  migrationsFolder: string,
  trace: WorkspaceMigrationTrace,
): void {
  const finishMigration = trace.beginMigration()
  try {
    trace.timeMigration(() => applyMigrations(database, migrationsFolder))
    finishMigration()
  } catch (error) {
    finishMigration(error)
    try {
      database.close()
    } catch {
      // Closed as the process ends.
    }
    throw new MigrationFailed(
      `BroCrew could not update this workspace's data: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
}
