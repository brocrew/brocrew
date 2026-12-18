import {
  ROUTED_REQUEST_EVENT_TYPES,
  STATES_THAT_END_THE_PROVIDER,
} from '../../shared/routed-request-events'

/**
 * The status rows the routed-requests fold acts on: a conversation's ending or error, and a row it
 * cannot read, which it counts. The fold's scan used to test every status row's payload, a table
 * read for each; on a large workspace those are hundreds of thousands of rows, of which about one
 * in eight passes (card 1343). The `+` keeps SQLite from reading them through the type index.
 */
const ENDING_STATES = [...STATES_THAT_END_THE_PROVIDER].map((state) => `'${state}'`).join(', ')
const A_STATUS_THE_ROUTED_FOLD_ACTS_ON = `+type = 'status' AND CASE
    WHEN json_valid(payload) AND json_type(payload) = 'object'
    THEN json_extract(payload, '$.state') IN (${ENDING_STATES})
    ELSE 1 END`

/** Built at open with the other indexes that change no data; without it the scan reads the table. */
export const ROUTED_STATUS_INDEX = {
  name: 'events_routed_status_idx',
  on: `events(session_id, generation) WHERE ${A_STATUS_THE_ROUTED_FOLD_ACTS_ON}`,
} as const

/**
 * Whether the routed-requests scan keeps a row: any of its other types, or a status row the index
 * above holds, found by rowid so the scan reads no status payload. Binds `@session` and
 * `@generation`.
 */
export const A_ROUTED_ROW_THE_FOLD_ACTS_ON = `(type IN (${ROUTED_REQUEST_EVENT_TYPES.filter(
  (type) => type !== 'status',
)
  .map((type) => `'${type}'`)
  .join(', ')})
  OR rowid IN (SELECT rowid FROM events
                WHERE ${A_STATUS_THE_ROUTED_FOLD_ACTS_ON}
                  AND session_id = @session AND generation = @generation))`
