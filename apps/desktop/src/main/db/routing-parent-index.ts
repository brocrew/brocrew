import type { AppDatabase } from './connection'

/** The conversation a routed question was passed up to, when its row reads as JSON. */
export const ROUTED_PARENT = `(CASE WHEN json_valid(payload) THEN json_extract(payload, '$.parent') END)`
/** Who a routed question went to, when its row reads as JSON. */
export const ROUTED_TO = `(CASE WHEN json_valid(payload) THEN json_extract(payload, '$.to') END)`

const INDEXES = [
  {
    name: 'events_request_parent_idx',
    on: `events(${ROUTED_PARENT}, session_id)
         WHERE type = 'request_routed' AND ${ROUTED_PARENT} IS NOT NULL`,
  },
  {
    name: 'events_request_routed_to_idx',
    // Leads with the type so the planner takes it over the other type index.
    on: `events(type, session_id, ${ROUTED_PARENT})
         WHERE type = 'request_routed' AND ${ROUTED_TO} IS NOT 'a-person'`,
  },
]

/**
 * Lets "who is waiting on this conversation" and "who routed to whom" seek instead of reading every
 * routed question. They change no data and are not migrations, so no recovery copy is made for
 * them and an older build opens the database and ignores them. If one cannot be created (a full
 * disk), the open goes on and says so; the next open tries again.
 */
export function createRoutingParentIndex(
  db: AppDatabase,
  warn: (line: string) => void = console.warn,
): void {
  for (const { name, on } of INDEXES) {
    try {
      db.exec(`CREATE INDEX IF NOT EXISTS ${name} ON ${on}`)
    } catch (error) {
      warn(
        `database: the index ${name} could not be created (${error instanceof Error ? error.message : String(error)}); reads that use it take the slower way, and the next open tries again`,
      )
    }
  }
}
