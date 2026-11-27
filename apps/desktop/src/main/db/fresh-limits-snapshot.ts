import type Database from 'better-sqlite3'
import { integer, type LimitsWriterStamp } from '../database/limits-checks'

/** Samples only the existing writer, outside its transactions and retained read cursors. */
export function limitsWriterSampler(
  db: Database.Database,
  noRetainedCursor: () => boolean,
  now: () => number = Date.now,
): () => LimitsWriterStamp | null {
  let statement: Database.Statement | undefined
  return () => {
    try {
      if (!db.open || db.inTransaction || !noRetainedCursor()) return null
      statement ??= db
        .prepare(
          'SELECT total_changes() AS changes, data_version AS version FROM pragma_data_version',
        )
        .safeIntegers(true)
      const row = statement.get() as { changes?: unknown; version?: unknown } | undefined
      const at = now()
      if (
        row === undefined ||
        !integer(row.changes) ||
        !integer(row.version) ||
        !Number.isFinite(at) ||
        !db.open ||
        db.inTransaction ||
        !noRetainedCursor()
      )
        return null
      return { writer: db, totalChanges: row.changes, dataVersion: row.version, at }
    } catch {
      return null
    }
  }
}
