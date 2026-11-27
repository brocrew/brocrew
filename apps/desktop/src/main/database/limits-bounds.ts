/** The most a limits read may hold: rows, bytes, one cell and one reply. */
export const LIMITS_READ_BOUNDS = Object.freeze({
  rows: 32_768,
  bytes: 32 * 1024 * 1024,
  cellBytes: 512 * 1024,
  replyBytes: 2 * 1024 * 1024,
})
