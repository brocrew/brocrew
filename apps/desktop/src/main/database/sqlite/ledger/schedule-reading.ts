import type { AppDatabase } from '../../../db/connection'
import { FOLD_TERM } from '../../../db/fold-index'
import type { ScheduleEvidenceRow } from '../../ledger-schedule'

const MAX_SCHEDULE_EVIDENCE_ROWS = 2_000
export const MAX_SCHEDULE_HISTORY_WALKED = 20_000

export function createScheduleLedgerRead(db: Pick<AppDatabase, 'prepare'>) {
  // The newest status row of a conversation's newest generation: one walk back down the index.
  const selectLastStatusAt = db.prepare(
    `SELECT created_at AS at FROM events INDEXED BY events_fold_idx
      WHERE ${FOLD_TERM} AND session_id = ? AND type = 'status'
      ORDER BY generation DESC, ordinal DESC LIMIT 1`,
  )
  const selectScheduleEvidenceRows = db.prepare(
    `WITH walk AS MATERIALIZED (
       SELECT ordinal, created_at, type, payload, generation
         FROM events INDEXED BY events_fold_idx
        WHERE ${FOLD_TERM} AND session_id = ?
        ORDER BY generation DESC, ordinal DESC
        LIMIT ?)
     SELECT ordinal, created_at, type, payload, generation, NULL AS walked FROM (
       SELECT ordinal, created_at, type, payload, generation,
              row_number() OVER (PARTITION BY kind
                                 ORDER BY created_at DESC, generation DESC,
                                          ordinal DESC) AS newest
         FROM (SELECT ordinal, created_at, type, payload, generation,
                      CASE WHEN type = 'launched' THEN 'life'
                           WHEN NOT json_valid(payload) THEN NULL
                           WHEN type = 'scheduled_work' AND json_extract(payload, '$.reset') = 1
                             THEN 'life'
                           WHEN type = 'status'
                             THEN CASE WHEN json_extract(payload, '$.state') IN ('ended', 'errored')
                                       THEN 'life' END
                           WHEN json_extract(payload, '$.receipt.tool') IN ('CronCreate', 'CronDelete')
                             THEN 'receipt'
                           WHEN json_type(payload, '$.receipt') IS NOT NULL THEN NULL
                           WHEN json_extract(payload, '$.source') LIKE 'app/%'
                             OR json_extract(payload, '$.source') LIKE 'this app%' THEN NULL
                           ELSE 'level' END AS kind
                 FROM walk
                WHERE type IN ('scheduled_work', 'launched', 'status'))
        WHERE kind IS NOT NULL)
      WHERE newest <= ?
     UNION ALL
     SELECT NULL, NULL, NULL, NULL, NULL, count(*) FROM walk
     ORDER BY created_at, ordinal, generation DESC`,
  )
  return {
    lastStatusAt(sessionId: string) {
      const row = selectLastStatusAt.get(sessionId) as { at: number } | undefined
      return row === undefined ? null : row.at
    },

    scheduleEvidenceRows(sessionId: string) {
      const answered = selectScheduleEvidenceRows.all(
        sessionId,
        MAX_SCHEDULE_HISTORY_WALKED + 1,
        MAX_SCHEDULE_EVIDENCE_ROWS,
      ) as {
        ordinal: number
        created_at: number
        type: string
        payload: string
        walked: number | null
      }[]
      const walked = answered.find((row) => row.walked !== null)?.walked ?? 0
      const rows = answered.filter((row) => row.walked === null)
      const given = new Set<string>()
      // How many rows of each kind were read: one that reached the cap may have more behind it.
      const read = { life: 0, receipt: 0, level: 0 }
      const kept = rows.flatMap((row): ScheduleEvidenceRow[] => {
        let payload: unknown
        try {
          payload = JSON.parse(row.payload) as unknown
        } catch {
          return []
        }
        if (row.type !== 'scheduled_work') read.life += 1
        else if (typeof payload === 'object' && payload !== null && 'receipt' in payload) {
          read.receipt += 1
        } else read.level += 1
        const key = `${String(row.created_at)}:${String(row.ordinal)}:${row.type}`
        if (given.has(key)) return []
        given.add(key)
        return [{ ordinal: row.ordinal, at: row.created_at, rowType: row.type, payload }]
      })
      const cut =
        Math.max(read.life, read.receipt, read.level) >= MAX_SCHEDULE_EVIDENCE_ROWS ||
        walked > MAX_SCHEDULE_HISTORY_WALKED
      return { rows: kept, cut }
    },
  }
}
