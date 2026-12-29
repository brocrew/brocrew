/**
 * How each conversation's newest closed turn ended, read from this index and not from the turn
 * rows. A turn's own row holds its whole prompt, so reading its ending stepped over the prompt's
 * pages, one cold random read after another for every conversation a list build names (card 1512).
 * The usage limits read each conversation's newest completed turn from it too.
 * Built at open with the other indexes that change no data; without it the read takes the turn
 * table, and says the same either way.
 */
export const LAST_ENDING_INDEX = {
  name: 'turn_last_ending_idx',
  // `closed_at` is in the key so the read is answered from the index alone.
  on: `turn(session_id, generation, ordinal, closed_at, end_reason)`,
} as const
