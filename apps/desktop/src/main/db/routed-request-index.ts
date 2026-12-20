/** The request a routing row names, when its row reads as JSON with a text one. */
const ROUTED_REQUEST_ID = `(CASE WHEN json_valid(payload) AND json_type(payload, '$.requestId') = 'text' THEN json_extract(payload, '$.requestId') END)`

/** A routing row that names no usable request: it may be any request, so its conversation is read. */
const ROUTED_WITHOUT_A_REQUEST = `(NOT json_valid(payload)
             OR json_type(payload, '$.requestId') IS NOT 'text'
             OR json_extract(payload, '$.requestId') = '')`

/**
 * The conversations to read to answer for some requests (bound as one JSON list): the ones that
 * routed them, and the ones with a routing row that names none. Without these indexes SQLite reads
 * every routing row's payload, a cold 3.4 s on a 20 GB workspace at launch. Each is named, so SQLite does
 * not take the type index instead; the store's connection leaves the name out when an index is not
 * there (`withOptionalIndexes`), and the read is then as it was.
 */
export const SESSIONS_THAT_ROUTED_ONE_OF = `SELECT session_id AS id FROM events INDEXED BY events_request_id_idx
      WHERE type = 'request_routed'
        AND ${ROUTED_REQUEST_ID} IN (SELECT value FROM json_each(?))
    UNION
    SELECT session_id AS id FROM events INDEXED BY events_request_without_id_idx
      WHERE type = 'request_routed' AND ${ROUTED_WITHOUT_A_REQUEST}`

/** Built at open with the other indexes that change no data. */
export const ROUTED_REQUEST_INDEXES = [
  {
    name: 'events_request_id_idx',
    on: `events(${ROUTED_REQUEST_ID}, session_id) WHERE type = 'request_routed'`,
  },
  {
    name: 'events_request_without_id_idx',
    on: `events(session_id) WHERE type = 'request_routed' AND ${ROUTED_WITHOUT_A_REQUEST}`,
  },
] as const
