import type { AppDatabase } from '../../src/main/db/connection'

/**
 * Copies one conversation's ledger, and nothing else, into a migrated scratch database. The
 * session row goes first because `events.session_id` references it; it carries no profile or
 * identity, so `agent_identity`, `work` and every other table stay empty. Then the event rows, in
 * ordinal order, with every field kept.
 */
export function copyTheLedger(from: AppDatabase, into: AppDatabase, session: string): void {
  into
    .prepare(
      `INSERT INTO provider_session (id, provider, cwd, status, created_at, updated_at)
       VALUES (?, 'claude', '/tmp/anywhere', 'idle', 1, 1)`,
    )
    .run(session)
  const insert = into.prepare(
    `INSERT INTO events (id, session_id, ordinal, type, payload, created_at, generation)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
  const rows = from
    .prepare(
      'SELECT id, ordinal, type, payload, created_at, generation FROM events WHERE session_id = ? ORDER BY ordinal',
    )
    .all(session) as {
    id: string
    ordinal: number
    type: string
    payload: string
    created_at: number
    generation: number
  }[]
  for (const row of rows)
    insert.run(row.id, session, row.ordinal, row.type, row.payload, row.created_at, row.generation)
}
