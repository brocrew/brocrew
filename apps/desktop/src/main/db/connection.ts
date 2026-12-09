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
