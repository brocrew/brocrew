import { observeDatabaseMemory } from '../database-memory'
import { statSync } from 'node:fs'
import Database from 'better-sqlite3'

export type AppDatabase = Database.Database

export type AppStatement = Database.Statement

/** The size the write-ahead log is cut back to once checkpointed. */
export const WAL_SIZE_LIMIT_BYTES = 8 * 1024 * 1024

/**
 * SQLite's default of 1000 made commits on Windows pause while they checkpointed; a smaller
 * threshold checkpoints less at a time, more often.
 */
const WAL_AUTOCHECKPOINT_PAGES = 250

function walBytes(file: string): number {
  return statSync(`${file}-wal`, { throwIfNoEntry: false })?.size ?? 0
}

/** A read-only connection for a worker that reads while the main writer writes. */
export function openReadOnlyDatabase(file: string, timeoutMs: number): AppDatabase {
  return new Database(file, { readonly: true, fileMustExist: true, timeout: timeoutMs })
}

/**
 * A worker's read-only reader of the live workspace. It rarely meets a lock under WAL; when it does
 * it answers busy or unavailable after 1 s and is asked again, rather than holding a worker behind
 * the writer. `notWal` is the failure when the file is not in WAL mode; `more` sets up the rest. A
 * throw while it is set up closes it.
 */
export function openWorkerReader(
  file: string,
  role: Parameters<typeof observeDatabaseMemory>[1],
  notWal?: () => Error,
  more?: (db: AppDatabase) => void,
): AppDatabase {
  const db = openReadOnlyDatabase(file, 1000)
  try {
    db.pragma('query_only = ON')
    db.pragma('cache_size = -4096')
    observeDatabaseMemory(db, role)
    if (notWal && db.pragma('journal_mode', { simple: true }) !== 'wal') throw notWal()
    more?.(db)
  } catch (error) {
    db.close()
    throw error
  }
  return db
}

export function openDatabase(
  file: string,
  options?: { readonly fileMustExist: boolean },
): AppDatabase {
  // A longer synchronous wait on the main-thread writer would block the window longer.
  // retryBusyWrite spends what is left of the same busy_timeout.
  const db = new Database(file, options)
  if (Number(db.pragma('page_count', { simple: true })) === 0) {
    db.pragma('auto_vacuum = INCREMENTAL')
  }
  db.pragma('journal_mode = WAL')
  db.pragma(`journal_size_limit = ${WAL_SIZE_LIMIT_BYTES}`)
  // journal_size_limit applies only when a checkpoint resets the log, so a log left large
  // (for example by a crash) is cut back once here.
  try {
    if (walBytes(file) > WAL_SIZE_LIMIT_BYTES) db.pragma('wal_checkpoint(TRUNCATE)')
  } catch (error) {
    console.warn(
      `The write-ahead log could not be cut back when the database opened: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  db.pragma(`wal_autocheckpoint = ${WAL_AUTOCHECKPOINT_PAGES}`)
  db.pragma('foreign_keys = ON')
  observeDatabaseMemory(db, 'writer')
  return db
}
