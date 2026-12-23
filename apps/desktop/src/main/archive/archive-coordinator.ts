/**
 * Catch-up work on the database (imports and rebuilds) runs here one at a time, so two passes
 * never derive the same session at once. It is cancelled once the quit starts and drained before
 * the database closes.
 *
 * A job must not await background work it submits: that work is queued behind the job, so it
 * would wait forever.
 */

type ArchiveGate = 'open' | 'background-closed' | 'closed'

const REFUSED = 'BroCrew is shutting down, so no new archive work was started'

export interface ArchiveCoordinator {
  readonly gate: ArchiveGate
  /**
   * Lets callers return their own "stopped" answer before queuing instead of catching the refusal.
   */
  readonly backgroundClosed: boolean
  /**
   * Queued so two passes never derive the same session at once (they would collide on
   * `(session_id, ordinal)`). `cancelled()` turns true once the gate closes; work should check it
   * between batches. A job still queued when the quit arrives still runs, starting
   * cancelled, and drain waits for it.
   */
  background<T>(work: (cancelled: () => boolean) => Promise<T>): Promise<T>
  /** Runs at once, beside the queue; cancelled and drained at the quit as a background job is. */
  alongside<T>(work: (cancelled: () => boolean) => Promise<T>): Promise<T>
  /** Refuse new work and cancel what is in flight. Idempotent; never un-done. */
  rejectNewBackgroundWork(): void
  /**
   * No timeout on purpose: one could only fire while a job is still writing to SQLite.
   * Never rejects; a failed job counts as finished.
   */
  drain(): Promise<void>
}

export function createArchiveCoordinator(): ArchiveCoordinator {
  let gate: ArchiveGate = 'open'
  const inFlight = new Set<Promise<void>>()
  let backgroundTail: Promise<void> = Promise.resolve()

  /** Tracks a settled copy so the drain waits for failed jobs too without unhandled rejections. */
  const track = <T>(work: Promise<T>): Promise<T> => {
    const settled = work.then(
      () => {},
      () => {},
    )
    inFlight.add(settled)
    void settled.then(() => inFlight.delete(settled))
    return work
  }

  return {
    get gate(): ArchiveGate {
      return gate
    },

    get backgroundClosed(): boolean {
      return gate !== 'open'
    },

    background<T>(work: (cancelled: () => boolean) => Promise<T>): Promise<T> {
      if (gate !== 'open') return Promise.reject(new Error(REFUSED))
      // Reads the gate on every call, so a job queued across the quit starts already cancelled.
      const run = (): Promise<T> => work(() => gate !== 'open')
      const result = backgroundTail.then(run, run)
      // Both arms, so a pass that threw does not stop the next one from running.
      backgroundTail = result.then(
        () => {},
        () => {},
      )
      return track(result)
    },

    alongside<T>(work: (cancelled: () => boolean) => Promise<T>): Promise<T> {
      if (gate !== 'open') return Promise.reject(new Error(REFUSED))
      return track(work(() => gate !== 'open'))
    },

    rejectNewBackgroundWork(): void {
      if (gate === 'open') gate = 'background-closed'
    },

    async drain(): Promise<void> {
      gate = 'closed'
      // Re-reads the set until it is empty; nothing new is admitted once closed, so the loop ends.
      for (let round = [...inFlight]; round.length > 0; round = [...inFlight]) {
        await Promise.all(round)
      }
    },
  }
}
