import type { AppDatabase } from '../../../db/connection'
import type { EventRow } from '../../../db/ledger-row-types'
import { toPersistedEvents } from '../../../db/stored-event-codec'
import { FOLD_TERM } from '../../../db/fold-index'
import { withOptionalIndexes } from '../../../db/optional-indexes'
import type { LedgerHistory, LedgerWindowQuery } from '../../ledger'
import { readAncestryContext } from './ancestry-read'
import type { TranscriptEvent } from '../../../../shared/conversation-events'

export function createLedgerHistoryRead(
  db: AppDatabase,
  activeGeneration: (sessionId: string) => number,
) {
  const selectEventWindow = db.prepare(
    `SELECT ordinal, payload, created_at FROM events
      WHERE session_id = ? AND generation = ? AND ordinal >= ? ORDER BY ordinal LIMIT ?`,
  )
  const selectNewestLaunched = db.prepare(
    `SELECT ordinal, payload, created_at FROM events INDEXED BY events_fold_idx
      WHERE ${FOLD_TERM} AND session_id = ? AND generation = ? AND type = 'launched'
        AND ordinal < ?
      ORDER BY ordinal DESC LIMIT 1`,
  )
  const selectNewestOfType = db.prepare(
    `SELECT ordinal, payload, created_at FROM events
      WHERE session_id = ? AND generation = ? AND type = ? AND ordinal >= ? AND ordinal < ?
      ORDER BY ordinal DESC LIMIT 1`,
  )
  const selectEventRange = db.prepare(
    `SELECT ordinal, payload, created_at FROM events
      WHERE session_id = ? AND generation = ? AND ordinal >= ? AND ordinal < ? ORDER BY ordinal`,
  )
  const selectTurnStarts = db.prepare(
    `SELECT ordinal FROM events
      WHERE session_id = ? AND generation = ? AND type = 'user_turn' AND ordinal < ?
      ORDER BY ordinal DESC LIMIT ?`,
  )
  /** The `maxEvents`-th event counting back — the floor the turn boundary is not allowed below. */
  const selectEventFloor = db.prepare(
    `SELECT ordinal FROM events
      WHERE session_id = ? AND generation = ? AND ordinal < ? ORDER BY ordinal DESC LIMIT 1 OFFSET ?`,
  )
  const selectAnyEventBelow = db.prepare(
    `SELECT EXISTS (SELECT 1 FROM events
                     WHERE session_id = ? AND generation = ? AND ordinal < ?) AS present`,
  )
  const selectToolsInForce = db.prepare(
    `SELECT ordinal, payload, created_at FROM events INDEXED BY events_inventory_idx
      WHERE type = 'tool_inventory' AND session_id = ? AND generation = ? AND ordinal < ?
      ORDER BY ordinal DESC LIMIT 1`,
  )
  const selectMaxOrdinal = db.prepare(
    `SELECT max(ordinal) AS max_ordinal FROM events WHERE session_id = ? AND generation = ?`,
  )
  return {
    selectMaxOrdinal,
    newestOfType(
      sessionId: string,
      type: TranscriptEvent['type'],
      before = Number.MAX_SAFE_INTEGER,
      from = 0,
    ) {
      const generation = activeGeneration(sessionId)
      for (let below = before; ;) {
        const rows = (
          type === 'launched'
            ? selectNewestLaunched.all(sessionId, generation, below)
            : type === 'tool_inventory'
              ? selectToolsInForce.all(sessionId, generation, below)
              : selectNewestOfType.all(sessionId, generation, type, from, below)
        ) as EventRow[]
        const row = rows[0]
        if (row === undefined || row.ordinal < from) return null
        const entry = toPersistedEvents(rows)[0]
        if (entry !== undefined) return entry
        below = row.ordinal
      }
    },

    eventsFrom(sessionId: string, fromOrdinal: number, limit: number) {
      const generation = activeGeneration(sessionId)
      for (let from = fromOrdinal; ;) {
        const rows = selectEventWindow.all(sessionId, generation, from, limit) as EventRow[]
        const last = rows[rows.length - 1]
        if (last === undefined) return []
        const entries = toPersistedEvents(rows)
        if (entries.length > 0) return entries
        from = last.ordinal + 1
      }
    },

    ancestryContext(
      sessionId: string,
      page: Parameters<LedgerHistory['ancestryContext']>[1],
      through: number,
      budget: number,
    ) {
      return readAncestryContext(
        db,
        sessionId,
        activeGeneration(sessionId),
        page,
        through,
        budget,
        (row) => toPersistedEvents([row])[0],
      )
    },

    turnWindow(sessionId: string, options: LedgerWindowQuery) {
      const generation = activeGeneration(sessionId)
      const turns = Math.max(1, Math.floor(options.turns))
      const maxEvents = Math.max(1, Math.floor(options.maxEvents))
      const before =
        options.before ??
        ((selectMaxOrdinal.get(sessionId, generation) as { max_ordinal: number | null } | undefined)
          ?.max_ordinal ?? -1) + 1

      const floorRow = selectEventFloor.get(sessionId, generation, before, maxEvents - 1) as
        { ordinal: number } | undefined
      const eventFloor = floorRow?.ordinal ?? 0

      const starts = selectTurnStarts.all(sessionId, generation, before, turns) as {
        ordinal: number
      }[]

      let from = eventFloor
      let cutAtTurn = false
      if (starts.length >= turns) {
        for (const row of starts) {
          if (row.ordinal < eventFloor) break
          from = row.ordinal
          cutAtTurn = true
        }
      }

      const hasOlder =
        (selectAnyEventBelow.get(sessionId, generation, from) as { present: number }).present === 1
      const inForce = hasOlder
        ? (selectToolsInForce.get(sessionId, generation, from) as EventRow | undefined)
        : undefined
      const toolsInForce =
        inForce === undefined
          ? undefined
          : toPersistedEvents([inForce]).find((row) => row.event.type === 'tool_inventory')
      return {
        entries: toPersistedEvents(
          selectEventRange.all(sessionId, generation, from, before) as EventRow[],
        ),
        from,
        hasOlder,
        ...(toolsInForce === undefined ? {} : { toolsInForce }),
        turnAligned: cutAtTurn || !hasOlder,
      }
    },
  }
}

export function createSqliteLedgerHistory(
  db: AppDatabase,
  activeGeneration: (sessionId: string) => number,
): LedgerHistory {
  const read = createLedgerHistoryRead(withOptionalIndexes(db), activeGeneration)
  return {
    async eventsFrom(sessionId, fromOrdinal, limit) {
      return read.eventsFrom(sessionId, fromOrdinal, limit)
    },
    async newestOfType(sessionId, type, before, from) {
      return read.newestOfType(sessionId, type, before, from)
    },
    async turnWindow(sessionId, options) {
      return read.turnWindow(sessionId, options)
    },
    async ancestryContext(sessionId, page, through, budget) {
      return read.ancestryContext(sessionId, page, through, budget)
    },
  }
}
