import type { AppDatabase } from './connection'

/** The conversation a routed question was passed up to, when its row reads as JSON. */
export const ROUTED_PARENT = `(CASE WHEN json_valid(payload) THEN json_extract(payload, '$.parent') END)`

/**
 * Lets "who is waiting on this conversation" seek instead of reading every routed question. It
 * changes no data and is not a migration, so no recovery copy is made for it and an older build
 * opens the database and ignores it. If it cannot be created (a full disk), the open goes on and
 * says so; the next open tries again.
 */
export function createRoutingParentIndex(
  db: AppDatabase,
  warn: (line: string) => void = console.warn,
): void {
  try {
    db.exec(
      `CREATE INDEX IF NOT EXISTS events_request_parent_idx ON events(${ROUTED_PARENT}, session_id)
         WHERE type = 'request_routed' AND ${ROUTED_PARENT} IS NOT NULL`,
    )
  } catch (error) {
    warn(
      `database: the index events_request_parent_idx could not be created (${error instanceof Error ? error.message : String(error)}); finding who waits on a conversation takes the slower way, and the next open tries again`,
    )
  }
}
