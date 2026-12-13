import type { SessionStore } from '../../../db/session-store'
import type { LedgerAppends, RowToAppend } from '../../ledger-appends'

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

/** {@link LedgerAppends} over today's synchronous store: one transaction per command. */
export function sqliteLedgerAppends(
  store: Pick<SessionStore, 'atomically' | 'append' | 'nextOrdinal'>,
): LedgerAppends {
  return {
    async appendTheseRows(rows, onAppended) {
      const ordinals = store.atomically(() => appendTheseRowsInTransaction(store, rows))
      onAppended(ordinals)
      return ordinals
    },
  }
}
