/**
 * The rows of one conversation that name one queued message, found by its id through the one
 * index on queue rows (`events_queued_message_idx`), so the cost does not grow with how many
 * messages the conversation has queued. The expression is the index's own key: the index does
 * not parse a row it holds an unreadable payload for, and a lookup that spells it another way
 * would scan.
 */
export const QUEUED_MESSAGE_ID = `CASE WHEN json_valid(payload) THEN json_extract(payload, '$.messageId') END`

export const QUEUED_ROWS_OF_A_MESSAGE = `FROM events INDEXED BY events_queued_message_idx
  WHERE session_id = @target AND type IN ('message_queued', 'message_unqueued')
    AND ${QUEUED_MESSAGE_ID} = @messageId`

/**
 * The index behind {@link QUEUED_ROWS_OF_A_MESSAGE}, made at open outside the numbered migrations
 * (like `ssh_host`), so an older build still opens the workspace. Its WHERE names only the row's
 * type; the id expression is worked out for queue rows alone.
 */
export const QUEUED_MESSAGE_INDEX = `CREATE INDEX IF NOT EXISTS events_queued_message_idx
  ON events (session_id, ${QUEUED_MESSAGE_ID}, generation, ordinal)
  WHERE type IN ('message_queued', 'message_unqueued')`
