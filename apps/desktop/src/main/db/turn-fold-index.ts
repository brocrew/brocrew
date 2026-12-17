/**
 * What the pieces fold reads of each `user_turn`: the row without the words it sent and gave, its
 * own text and its prompt updates, which the fold never reads. On a large workspace those turns
 * hold most of the ledger's bytes, so a cold fold that read them from the table walked every
 * turn's whole row; from this index it reads only what it keeps (card 1343).
 */
export const TURN_FOLD_PAYLOAD = `(CASE WHEN json_valid(payload) THEN
     CASE WHEN json_extract(payload, '$.type') = 'user_turn'
          THEN json_remove(payload, '$.sent', '$.given', '$.text', '$.promptUpdates')
          ELSE json_remove(payload, '$.sent', '$.given', '$.promptUpdates') END
   ELSE payload END)`

/**
 * The term naming a turn, in the index and in its read alike. Its `+` keeps SQLite from reading the
 * turns through `events_kind_owner_idx`, which its statistics prefer on a real workspace and which
 * walks every turn's row; without this index the read takes the ledger's own unique index.
 */
export const A_TURN = `+type = 'user_turn'`

/** Built at open with the other indexes that change no data; without it the fold reads the table. */
export const TURN_FOLD_INDEX = {
  name: 'events_turn_fold_idx',
  on: `events(session_id, generation, ordinal, created_at, ${TURN_FOLD_PAYLOAD})
         WHERE ${A_TURN}`,
} as const
