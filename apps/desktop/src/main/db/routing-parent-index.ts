import type { AppDatabase } from './connection'
import { TURN_ENDING_EVIDENCE_INDEX, TURN_ENDING_EVIDENCE_TERM } from './turn-ending-evidence'
import { CARD_TARGET } from './card-target-index'
import {
  PIECES_COVER_INDEX,
  QUESTIONS_COVER_INDEX,
  ROUTED_COVER_INDEX,
} from './fold-cover-indexes'
import { QUEUED_MESSAGE_INDEX } from './queued-message-rows'
import { ROUTED_STATUS_INDEX } from './routed-status-index'
import { TURN_FOLD_INDEX } from './turn-fold-index'

/** The conversation a routed question was passed up to, when its row reads as JSON. */
export const ROUTED_PARENT = `(CASE WHEN json_valid(payload) THEN json_extract(payload, '$.parent') END)`
/** Who a routed question went to, when its row reads as JSON. */
export const ROUTED_TO = `(CASE WHEN json_valid(payload) THEN json_extract(payload, '$.to') END)`

const INDEXES = [
  {
    name: TURN_ENDING_EVIDENCE_INDEX,
    on: `events(turn_id, ordinal) WHERE ${TURN_ENDING_EVIDENCE_TERM}`,
  },
  {
    name: CARD_TARGET.index,
    on: `events(session_id, generation, ${CARD_TARGET.category}, ${CARD_TARGET.key}, ordinal)
         WHERE ${CARD_TARGET.term}`,
  },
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
  QUEUED_MESSAGE_INDEX,
  TURN_FOLD_INDEX,
  ROUTED_STATUS_INDEX,
  PIECES_COVER_INDEX,
  ROUTED_COVER_INDEX,
  QUESTIONS_COVER_INDEX,
]

/**
 * Lets routing and direct card navigation seek their event keys. They change no data and are not migrations, so no recovery copy is made for
 * them and an older build opens the database and ignores them. If one cannot be created, opening continues with a warning and retries next time.
 * Routing can use slower reads; direct card navigation needs its index.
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
        `database: the index ${name} could not be created (${error instanceof Error ? error.message : String(error)}); some reads may fail or take longer until the next open tries again`,
      )
    }
  }
}
