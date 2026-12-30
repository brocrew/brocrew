import type { AppDatabase } from './connection'
import type { ActivityRow, EventRow } from './ledger-row-types'
import type { LedgerWalk } from '../../shared/question-contracts'
import { ACTIVITY_EVENT_TYPES } from '../../shared/recent-activity'
import { toPersistedEvents } from './stored-event-codec'

interface ActivityEventRow extends EventRow {
  session_id: string
}

export function createActivityWindowRead(db: AppDatabase) {
  const countPlacedConversations = db.prepare(
    `SELECT count(*) AS n FROM provider_session WHERE agent_identity_id IS NOT NULL`,
  )
  // Other event types, including torn rows, do not participate in this read.
  const selectActivityWindow = db.prepare(
    `SELECT e.session_id AS session_id, e.ordinal AS ordinal, e.payload AS payload,
            e.created_at AS created_at
       FROM provider_session s
       JOIN events e ON e.session_id = s.id
      WHERE s.agent_identity_id IS NOT NULL
        AND e.created_at >= ? AND e.created_at < ?
        AND e.generation = coalesce(
              (SELECT d.active FROM derived_generation d WHERE d.session_id = e.session_id), 0)
        AND e.type IN (${ACTIVITY_EVENT_TYPES.map((type) => `'${type}'`).join(', ')})
      ORDER BY e.created_at, e.session_id, e.ordinal`,
  )

  return {
    activityWindow(from: number, to: number): LedgerWalk<ActivityRow> {
      const selected = selectActivityWindow.all(from, to) as ActivityEventRow[]
      const rows: ActivityRow[] = []
      let rowsUnread = 0
      for (const row of selected) {
        const [entry] = toPersistedEvents([row], () => {})
        if (entry === undefined) rowsUnread++
        else rows.push({ sessionId: row.session_id, ...entry })
      }
      return {
        rows,
        walk: 'one-window-over-every-agents-conversation',
        ledgers: (countPlacedConversations.get() as { n: number }).n,
        rowsUnread,
      }
    },
  }
}
