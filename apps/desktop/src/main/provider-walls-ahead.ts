/** How long the read-ahead rests after a write before it reads the provider limits again. */
export const WALLS_AHEAD_REST_MS = 5_000

/**
 * Reads the provider limits ahead on this thread, so that a delivery hold or a restart finds them
 * already read. It reads on while a backlog is left, then again only after something is written,
 * at most once a rest: with nothing written, it reads nothing.
 *
 * `readAhead` answers whether the read caught up. Returns what stops it.
 */
export function keepTheWallsReadAhead(
  readAhead: () => boolean,
  hearWrites: (heard: () => void) => () => void,
): () => void {
  let due: ReturnType<typeof setTimeout> | null = null
  let stopped = false
  const readAfter = (ms: number): void => {
    if (stopped || due !== null) return
    due = setTimeout(() => {
      due = null
      if (!readAhead()) readAfter(0)
    }, ms)
    due.unref?.()
  }
  const stopHearing = hearWrites(() => readAfter(WALLS_AHEAD_REST_MS))
  readAfter(0)
  return () => {
    stopped = true
    stopHearing()
    if (due !== null) clearTimeout(due)
  }
}
