import type { TranscriptEvent } from '../../shared/conversation-events'

/** One row for a conversation's ledger: at the ordinal it names, or at the first free one from a floor. */
export interface RowToAppend {
  readonly sessionId: string
  readonly event: TranscriptEvent
  readonly at: number
  /** A live conversation's counter is the floor, so a row never takes an ordinal it handed out. */
  readonly ordinal: number | { readonly atLeast: number }
}

/**
 * The caller's own step for the rows a command appended, given the ordinal each took in order. It
 * runs synchronously once the command's transaction has committed and before the command resolves,
 * so nothing the caller does next can take a row's ordinal first: it moves each running
 * conversation's counter past its rows and shows them. Once the writer runs on its own worker, it
 * runs as the reply is handled, before its promise resolves.
 */
export type RowsAppended = (ordinals: readonly number[]) => void

/** Rows for conversations' ledgers, written as one awaited command (card 327). */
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
