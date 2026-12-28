import type { LastReported } from '../../../../shared/who-called-whom'
import type { AppDatabase } from '../../../db/connection'
import type { PersistedEvent } from '../../../db/ledger-row-types'
import { toPersistedEvents } from '../../../db/stored-event-codec'

/** Read model facts, ledger heads and the newest relevant context event in one snapshot. */
export function prepareConversationReports(
  db: AppDatabase,
  newestOfType: (
    sessionId: string,
    type: 'context_reading',
    before: number,
    from: number,
  ) => PersistedEvent | null,
) {
  const select = db.prepare<
    [{ asked: string; lookback: number }],
    {
      conversation: string
      model: string | null
      effort: string | null
      reportedModel: string | null
      reportedEffort: string | null
      through: number
      fromOrdinal: number
      reuseContext: 0 | 1
      ordinal: number | null
      payload: string | null
      created_at: number | null
    }
  >(
    `WITH heads AS MATERIALIZED (
      SELECT session.id AS conversation, session.model, session.reasoning_effort AS effort,
             session.reported_model AS reportedModel, session.reported_effort AS reportedEffort,
             COALESCE(generation.active, 0) AS active,
             asked.value ->> 1 AS previousThrough,
             COALESCE((SELECT max(events.ordinal) FROM events
               WHERE events.session_id = session.id
                 AND events.generation = COALESCE(generation.active, 0)), -1) + 1 AS through
        FROM json_each(@asked) AS asked
        JOIN provider_session AS session ON session.id = (asked.value ->> 0)
        LEFT JOIN derived_generation AS generation ON generation.session_id = session.id
    ), floors AS (
      SELECT heads.*, MAX(0, through - @lookback) AS floor FROM heads
    ), bounds AS (
      SELECT floors.*,
             COALESCE(previousThrough BETWEEN floor AND through, 0) AS reuseContext
        FROM floors
    ), readings AS (
      SELECT bounds.*, CASE WHEN reuseContext THEN previousThrough ELSE floor END AS fromOrdinal
        FROM bounds
    )
    SELECT conversation, model, effort, reportedModel, reportedEffort, through, fromOrdinal,
           reuseContext, event.ordinal, event.payload, event.created_at
      FROM readings
      LEFT JOIN events AS event ON event.rowid = (
        SELECT rowid FROM events INDEXED BY events_kind_owner_idx
         WHERE type = 'context_reading' AND session_id = readings.conversation
           AND generation = readings.active AND ordinal >= readings.fromOrdinal
           AND ordinal < readings.through
         ORDER BY ordinal DESC LIMIT 1
      )`,
  )
  return (asked: readonly (readonly [string, number | null])[], lookback: number) =>
    select.all({ asked: JSON.stringify(asked), lookback }).map((row) => {
      let latest: LastReported['context'] = null
      if (row.ordinal !== null && row.payload !== null && row.created_at !== null) {
        const [read] = toPersistedEvents([
          { ordinal: row.ordinal, payload: row.payload, created_at: row.created_at },
        ])
        // Just as in the single-conversation reader, step past a damaged newest row.
        const entry =
          read ?? newestOfType(row.conversation, 'context_reading', row.ordinal, row.fromOrdinal)
        if (entry?.event.type === 'context_reading')
          latest = { reading: entry.event.reading, at: entry.at }
      }
      return {
        conversation: row.conversation,
        through: row.through,
        reuseContext: row.reuseContext === 1,
        latest,
        report: {
          model: row.reportedModel ?? row.model,
          modelFrom:
            row.reportedModel !== null ? 'its-provider' : row.model !== null ? 'its-setting' : null,
          effort: row.reportedEffort ?? row.effort,
          effortFrom:
            row.reportedEffort !== null ? 'its-provider' : row.effort !== null ? 'its-setting' : null,
        } satisfies Omit<LastReported, 'context'>,
      }
    })
}
