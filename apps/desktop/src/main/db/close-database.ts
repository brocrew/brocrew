import Database from 'better-sqlite3'
import type { AppDatabase } from './connection'

/** The final writer stays open until its WAL has been checkpointed. */
export function closeDatabase(db: AppDatabase): void {
  const [result] = db.pragma('wal_checkpoint(TRUNCATE)') as Array<{
    busy: number
    log: number
    checkpointed: number
  }>
  if (result === undefined || result.busy !== 0 || result.log !== result.checkpointed)
    throw new Error(`Database checkpoint did not finish: ${JSON.stringify(result)}`)
  db.close()
}

/**
 * A second connection on the file, opened before the main writer closes so that closing the
 * writer cannot checkpoint the log. The constructor alone need not join the log, so the schema is
 * read.
 */
export function openLogHolder(file: string): AppDatabase {
  const database = new Database(file, { fileMustExist: true })
  try {
    database.pragma('schema_version', { simple: true })
  } catch (error) {
    database.close()
    throw error
  }
  return database
}
