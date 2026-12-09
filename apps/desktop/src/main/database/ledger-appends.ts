import type { TranscriptEvent } from '../../shared/conversation-events'

/** At the ordinal it names, or at the larger of a floor and the ledger's next ordinal. */
export interface RowToAppend {
  readonly sessionId: string
  readonly event: TranscriptEvent
  readonly at: number
  /** A running session's counter goes here, so a row never lands below an ordinal it handed out. */
  readonly ordinal: number | { readonly atLeast: number }
}

/**
 * Runs after the commit and before the command resolves, so nothing else takes those ordinals
 * first.
 */
export type RowsAppended = (ordinals: readonly number[]) => void

export interface LedgerAppends {
  /**
   * The rows in order, all or none. Answers the ordinal each took, in order; `onAppended` has run by
   * then, so the caller's counter and windows have moved before anything it does next.
   */
  appendTheseRows(
    rows: readonly RowToAppend[],
    onAppended: RowsAppended,
  ): Promise<readonly number[]>
}
