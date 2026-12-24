/**
 * The rows of one conversation that name one queued message, found by its id through the one
 * index on queue rows (`events_queued_message_idx`), so the cost does not grow with how many
 * messages the conversation has queued. The expression is the index's own key: the index does
 * not parse a row it holds an unreadable payload for, and a lookup that spells it another way
 * would scan.
 */
const QUEUED_MESSAGE_ID = `CASE WHEN json_valid(payload) THEN json_extract(payload, '$.messageId') END`

const QUEUED_ROWS_NAMING = `FROM events INDEXED BY events_queued_message_idx
  WHERE session_id = @target AND type IN ('message_queued', 'message_unqueued')
    AND ${QUEUED_MESSAGE_ID}`

export const QUEUED_ROWS_OF_A_MESSAGE = `${QUEUED_ROWS_NAMING} = @messageId`

/** The same rows for several messages of one conversation, `@messageIds` a JSON list, each with its id. */
export const QUEUED_ROWS_OF_MESSAGES = `SELECT ${QUEUED_MESSAGE_ID} AS message, type, payload
  ${QUEUED_ROWS_NAMING} IN (SELECT value FROM json_each(@messageIds))`

/**
 * The index behind {@link QUEUED_ROWS_OF_A_MESSAGE}, made at open with the routing indexes, outside
 * the numbered migrations, so an older build still opens the workspace. Its WHERE names only the
 * row's type; the id expression is worked out for queue rows alone. The lookup names the index and
 * repeats the type term; a connection that opens before the index exists drops the hint
 * (`withOptionalIndexes`), so the same rows are read, more slowly, until it is built.
 */
export const QUEUED_MESSAGE_INDEX = {
  name: 'events_queued_message_idx',
  on: `events(session_id, ${QUEUED_MESSAGE_ID}, generation, ordinal)
         WHERE type IN ('message_queued', 'message_unqueued')`,
} as const
