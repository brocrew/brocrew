import type { SessionStore } from '../../../db/session-store'
import type { RowToAppend } from '../../ledger-appends'

/**
 * Appends the rows in order, inside a transaction its caller holds, and answers the ordinal each
 * took. Each ordinal is read after the rows before it, so rows for one ledger take consecutive ones.
 * It moves no live counter: its caller's after-commit step does.
 */
export function appendTheseRowsInTransaction(
  store: Pick<SessionStore, 'append' | 'nextOrdinal'>,
  rows: readonly RowToAppend[],
): number[] {
  return rows.map((row) => {
    const ordinal =
      typeof row.ordinal === 'number'
        ? row.ordinal
        : Math.max(row.ordinal.atLeast, store.nextOrdinal(row.sessionId))
    store.append(row.sessionId, ordinal, row.event, row.at)
    return ordinal
  })
}
