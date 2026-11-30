import type { TurnEndReason } from '../db/session-store-parts/session-store-rows'

/** How a conversation's life ends on its row, as awaited commands (card 327). */
export interface SessionLives {
  /**
   * Its terminal status, with the reason its open turn ended, in one transaction. `true` when a
   * turn was still open. `launchedAs`, when given, is the id a launch asked for under which
   * nothing was written; it is let go in the same transaction, so the next start is a first start.
   */
  terminate(
    sessionId: string,
    status: 'ended' | 'errored',
    reason: TurnEndReason,
    at: number,
    launchedAs: string | null,
  ): Promise<boolean>
  /** The conversations a graceful quit closed, so they come back open on the next launch. */
  closedByTheQuit(sessionIds: readonly string[], at: number): Promise<void>
  /** A turn the app left open, closed with `reason`. `true` when one was open. */
  closeOpenTurn(sessionId: string, reason: TurnEndReason, at: number): Promise<boolean>
}
