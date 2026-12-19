import type { LedgerWalk } from '../../src/shared/question-contracts'

/** A completed walk of every conversation that routed: nothing unread, and at least one ledger even for no rows. */
export function routedLedgerWalk<Row>(rows: readonly Row[]): LedgerWalk<Row> {
  return {
    rows,
    walk: 'every-conversation-that-routed',
    ledgers: Math.max(rows.length, 1),
    rowsUnread: 0,
  }
}
