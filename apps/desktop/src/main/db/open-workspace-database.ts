import { refuseSideFilesBefore0218 } from '../database/sqlite/workspace/side-file-import'
import {
  isRetiredHourlyLineage,
  migrationsRecordedIn,
  type BuildMigration,
} from '../recovery/database-facts'
import { WorkspaceUnavailable } from '../workspace-startup'
import { openDatabase, type AppDatabase } from './connection'
import { addHourlyColumns, applyMigrations } from './migrate'
import {
  howTheDatabaseFits,
  NewerDatabaseError,
  openOrRefuse,
  UnreadableDatabaseError,
} from './newer-database'
import { createRoutingParentIndex } from './routing-parent-index'
import { errorMessage } from '@brobot2/runtime/wire-values'

export class MigrationFailed extends Error {}

export interface WorkspaceDatabaseOpening {
  readonly file: string
  /** The workspace's data folder: where its side files are and what a refusal names. */
  readonly folder: string
  /** A workspace that already exists is opened, never created. */
  readonly existing: boolean
  readonly migrationsFolder: string
  readonly build: readonly BuildMigration[]
  /** Not called on a refusal or failed migration; it may throw its own error. */
  readonly openFailed?: () => void
  /** Lets the caller report the migrations as they run. */
  readonly migrate?: (apply: () => void) => void
  /** Where a note about an open that went on without something goes; the console by default. */
  readonly warn?: (line: string) => void
  /** Where each index the open built or dropped is said, with the time it took. */
  readonly indexed?: (line: string) => void
  /** Told before each index is built: how many are built, of how many this open builds. */
  readonly building?: (done: number, total: number) => void
}

/**
 * Refuses (openOrRefuse, refuseSideFilesBefore0218) before migrating. A failed migration closes
 * the database and throws MigrationFailed.
 */
export function openWorkspaceDatabase(opening: WorkspaceDatabaseOpening): AppDatabase {
  const database = (() => {
    try {
      return openDatabase(opening.file, opening.existing ? { fileMustExist: true } : undefined)
    } catch (error) {
      opening.openFailed?.()
      if (opening.existing) throw new WorkspaceUnavailable(opening.file, error)
      throw error
    }
  })()
  openOrRefuse(database, opening.build, { folder: opening.folder })
  refuseSideFilesBefore0218(database, opening.folder)
  const apply = () => {
    database
      .transaction(() => {
        const fit = howTheDatabaseFits(database, opening.build)
        if (fit.kind === 'newer') throw new NewerDatabaseError(opening.folder, fit)
        if (fit.kind === 'unreadable') throw new UnreadableDatabaseError(opening.folder, fit.detail)
        const recorded = migrationsRecordedIn(database)
        if (
          recorded.kind !== 'recorded' ||
          !isRetiredHourlyLineage(recorded.migrations, opening.build)
        )
          return
        addHourlyColumns(database)
        const retired = recorded.migrations.at(-1)!
        database
          .prepare('DELETE FROM __drizzle_migrations WHERE created_at = ? AND hash = ?')
          .run(retired.createdAt, retired.hash)
      })
      .immediate()
    applyMigrations(database, opening.migrationsFolder)
  }
  try {
    if (opening.migrate === undefined) apply()
    else opening.migrate(apply)
  } catch (error) {
    try {
      database.close()
    } catch {
      // A failed close must not hide the migration error.
    }
    if (error instanceof NewerDatabaseError || error instanceof UnreadableDatabaseError) throw error
    throw new MigrationFailed(
      `BroCrew could not update this workspace's data: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
  // After `migrate` returns, so its caller can show that the data is updating while these build.
  createRoutingParentIndex(database, opening.warn, opening.indexed, opening.building)
  return database
}

/** A failed open as plain data, so the storage worker can post it to main. */
export type OpenFailure =
  | { readonly kind: 'migration'; readonly message: string; readonly cause: string }
  | { readonly kind: 'newer'; readonly folder: string; readonly fit: NewerDatabaseError['fit'] }
  | { readonly kind: 'unreadable'; readonly folder: string; readonly detail: string }
  | { readonly kind: 'unavailable'; readonly file: string; readonly cause: string }
  | { readonly kind: 'other'; readonly message: string }

export function describeOpenFailure(error: unknown, file: string): OpenFailure {
  if (error instanceof MigrationFailed)
    return { kind: 'migration', message: error.message, cause: errorMessage(error.cause) }
  if (error instanceof NewerDatabaseError)
    return { kind: 'newer', folder: error.folder, fit: error.fit }
  if (error instanceof UnreadableDatabaseError)
    return { kind: 'unreadable', folder: error.folder, detail: error.detail }
  if (error instanceof WorkspaceUnavailable)
    return { kind: 'unavailable', file, cause: errorMessage(error.cause) }
  return { kind: 'other', message: errorMessage(error) }
}

export function openFailureFrom(failure: OpenFailure): Error {
  switch (failure.kind) {
    case 'migration':
      return new MigrationFailed(failure.message, { cause: new Error(failure.cause) })
    case 'newer':
      return new NewerDatabaseError(failure.folder, failure.fit)
    case 'unreadable':
      return new UnreadableDatabaseError(failure.folder, failure.detail)
    case 'unavailable':
      return new WorkspaceUnavailable(failure.file, new Error(failure.cause))
    case 'other':
      return new Error(failure.message)
  }
}
