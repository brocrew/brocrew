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

const paths = (keys: readonly string[]): string => keys.map((key) => `'$.${key}'`).join(', ')
const WORDS = ['sent', 'given']
/** Of a held message, what the pieces fold never reads: its words and how it was delivered. */
const HELD_MESSAGE_UNREAD = [
  ...WORDS,
  'text',
  'attachments',
  'movedFrom',
  'relayedFromProfile',
  'answeredQuestion',
  'unansweredQuestion',
  'asks',
  'about',
  'providerFailureHolder',
  'retryAfterUsageRefusal',
  'messageAct',
  'pressed',
  'forItsNextStart',
  'sendInProgress',
  'detail',
]
/** Of the other piece rows, the keys the pieces fold never reads, by type. */
const PIECE_ROW_UNREAD: Readonly<Record<string, readonly string[]>> = {
  turn: ['turnId', 'endedCommands'],
  background_work: ['progress', 'dropped', 'source'],
  scheduled_work: ['receipt', 'reset', 'dropped', 'source'],
  request_routed: ['originalOpening'],
  user_decision: ['movedTo'],
  reopened: ['itsCopyWasReplaced', 'broughtBack'],
  work_interrupted: ['agentProfile'],
}

/** A piece row as the fold takes it: the keys it never reads are left out. */
export const PIECE_ROW_PAYLOAD = `CASE WHEN json_valid(payload) THEN
                   CASE WHEN type IN ('message_queued', 'message_unqueued')
                             AND json_extract(payload, '$.type') = type
                        THEN json_remove(payload, ${paths(HELD_MESSAGE_UNREAD)})
                        ${Object.entries(PIECE_ROW_UNREAD)
                          .map(
                            ([type, keys]) =>
                              `WHEN type = '${type}' THEN json_remove(payload, ${paths([...WORDS, ...keys])})`,
                          )
                          .join('\n                        ')}
                        ELSE json_remove(payload, ${paths(WORDS)}) END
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
  name: 'events_pieces_keys_idx',
  on: `events(session_id, generation, ordinal, type, created_at, (${PIECE_ROW_PAYLOAD}))
         WHERE ${PIECE_ROW_TERM}`,
} as const

/**
 * A row that is a JSON object, with only the named top-level keys, each as stored: an absent key
 * stays absent and a null stays null. Any other row as it is, so a torn one still reads as torn.
 */
const onlyTheKeys = (keys: readonly string[]): string => {
  const kept = keys.map((key) => `'${key}', payload -> '$.${key}'`).join(', ')
  // An absent key comes out of json_object as null, so it is removed again; `$.""` is no key.
  const absent = keys
    .map(
      (key) => `CASE WHEN json_type(payload, '$.${key}') IS NULL THEN '$.${key}' ELSE '$.""' END`,
    )
    .join(', ')
  return `CASE WHEN json_valid(payload) AND json_type(payload) = 'object'
                THEN json_remove(json_object(${kept}), ${absent}) ELSE payload END`
}

/**
 * The routed requests the routed fold reads (`launched` is read without its payload, and a status
 * row is found by its own index), each with only the keys the fold reads of it. A question's words
 * are left out: the routed fold needs its id and piece, and the questions read has its own index.
 */
const ROUTED_ROW_TYPES = ROUTED_REQUEST_EVENT_TYPES.filter(
  (type) => type !== 'status' && type !== 'launched',
)
export const ROUTED_COVER_TERM = `type IN (${listed(ROUTED_ROW_TYPES)})`
export const ROUTED_ROW_PAYLOAD = onlyTheKeys([
  'type',
  'requestId',
  'id',
  'to',
  'because',
  'parent',
  'outcome',
  'ending',
  'piece',
  'passedUpFrom',
])
export const ROUTED_COVER_INDEX = {
  name: 'events_routed_keys_idx',
  on: `events(session_id, generation, ordinal, type, created_at, (${ROUTED_ROW_PAYLOAD}))
         WHERE ${ROUTED_COVER_TERM}`,
} as const

/**
 * The questions raised, apart from the routed rows: a read that walked the routed index to find
 * them would read every routed row of the ledger for each question (card 1573). Leads with the
 * type, so the read seeks the two types and nothing else, and holds only the keys the read takes.
 */
export const QUESTIONS_COVER_TERM = `type IN ('user_input_request', 'question_asked')`
export const QUESTION_ROW_PAYLOAD = onlyTheKeys([
  'id',
  'requestId',
  'prompt',
  'questions',
  'piece',
  'passedUpFrom',
  'context',
  'move',
  'action',
  'files',
])
export const QUESTIONS_COVER_INDEX = {
  name: 'events_questions_keys_idx',
  on: `events(type, session_id, generation, ordinal, (${QUESTION_ROW_PAYLOAD}))
         WHERE ${QUESTIONS_COVER_TERM}`,
} as const

/** Whether the database has this index now; a statement naming it is prepared only then. */
export function anIndexExists(db: AppDatabase, name: string): boolean {
  return (
    db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?`).get(name) !==
    undefined
  )
}
