/** The provider, whether a key is set and since when, and whether its sign-in is usable and whose. */
type Known = readonly [unknown, boolean?, (number | null)?, (boolean | null)?, string?]

/** Whether the key or the sign-in is another one; a first answer only says which one it is. */
export const credentialChanged = (next: Known, before: Known): boolean =>
  (before[1] !== undefined && (next[1] !== before[1] || next[2] !== before[2])) ||
  (before[3] !== null && (next[3] !== before[3] || next[4] !== before[4]))
