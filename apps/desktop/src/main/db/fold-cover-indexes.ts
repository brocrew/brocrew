import { ROUTED_REQUEST_EVENT_TYPES } from '../../shared/routed-request-events'
import type { AppDatabase } from './connection'

const listed = (types: readonly string[]): string => types.map((type) => `'${type}'`).join(', ')

/** The rows the pieces fold reads of a ledger besides its opening turns (card 1343). */
const PIECE_ROW_TYPES = [
  'work_given',
  'work_replied',
  'work_taken_back',
  'work_retitled',
  'work_status_set',
  'work_rebriefed',
  'work_closed',
  'message_unqueued',
  'user_decision',
  'reopened',
  'reply_undelivered',
  'message_queued',
  'replaced_by',
  'work_restarted',
  'request_routed',
  'request_stranded',
  'turn',
  'status',
  'work_interrupted',
  'background_work',
  'scheduled_work',
] as const
export const PIECE_ROW_TERM = `type IN (${listed(PIECE_ROW_TYPES)})`

/** A piece row as the fold takes it: the words it sent and gave are left out of what it reads. */
export const PIECE_ROW_PAYLOAD = `CASE WHEN json_valid(payload) THEN
                   CASE WHEN type IN ('message_queued', 'message_unqueued')
                             AND json_extract(payload, '$.type') = type
                        THEN json_remove(payload, '$.sent', '$.given', '$.text')
                        ELSE json_remove(payload, '$.sent', '$.given') END
                 ELSE payload END`

/**
 * What a cold first list spends its time on is one random read of the events table for each ledger
 * row it folds, about 850,000 on a Default-scale workspace (card 1573). These indexes hold the rows
 * the pieces fold, the routed fold and the raised-questions read read, in ledger order, so a fold
 * reads its ledger in one walk. Built at open with the others; a read uses one only when it exists, and says the same
 * either way.
 *
 * SQLite works out this index's payload again to delete or change a row, so a SQLite upgrade that
 * changes what `json_remove` returns needs it under a new name, built afresh.
 */
export const PIECES_COVER_INDEX = {
  name: 'events_pieces_cover_idx',
  on: `events(session_id, generation, ordinal, type, created_at, (${PIECE_ROW_PAYLOAD}))
         WHERE ${PIECE_ROW_TERM}`,
} as const

/**
 * The routed requests the routed fold reads whole (`launched` is read without its payload, and a
 * status row is found by its own index).
 */
const ROUTED_ROW_TYPES = ROUTED_REQUEST_EVENT_TYPES.filter(
  (type) => type !== 'status' && type !== 'launched',
)
export const ROUTED_COVER_TERM = `type IN (${listed(ROUTED_ROW_TYPES)})`
export const ROUTED_COVER_INDEX = {
  name: 'events_routed_cover_idx',
  on: `events(session_id, generation, ordinal, type, created_at, payload)
         WHERE ${ROUTED_COVER_TERM}`,
} as const

/**
 * The questions raised, apart from the routed rows: a read that walked the routed index to find
 * them would read every routed row of the ledger for each question (card 1573). Leads with the
 * type, so the read seeks the two types and nothing else.
 */
export const QUESTIONS_COVER_TERM = `type IN ('user_input_request', 'question_asked')`
export const QUESTIONS_COVER_INDEX = {
  name: 'events_questions_cover_idx',
  on: `events(type, session_id, generation, ordinal, payload) WHERE ${QUESTIONS_COVER_TERM}`,
} as const

/** Whether the database has this index now; a statement naming it is prepared only then. */
export function anIndexExists(db: AppDatabase, name: string): boolean {
  return (
    db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?`).get(name) !==
    undefined
  )
}
