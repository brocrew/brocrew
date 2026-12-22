import type { AppDatabase } from './connection'
import { LimitsMaterialization } from './bounded-limits-statements'
import { preparingWith, readsFrom, statementWith } from './statements'
import { LimitsReadUnavailable } from '../database/limits-read-protocol'
import { notedInBoth, rowsUnreadOnce, type RowsUnread } from '../../shared/rows-unread'
import { WORK_SEARCH_BOUNDS } from '../../shared/work-search'

export class WorkSearchPageBudget {
  private rows = 0
  private failed = false

  constructor(private readonly outOfTime: () => boolean = () => false) {}

  get returnedRows(): number {
    return this.rows
  }
  get overflowed(): boolean {
    return this.failed
  }

  database(db: AppDatabase): AppDatabase {
    const count = function* (
      this: WorkSearchPageBudget,
      source: Iterable<Record<string, unknown>>,
    ) {
      for (const row of source) {
        if (this.outOfTime() || this.rows === WORK_SEARCH_BOUNDS.pageRows) {
          this.failed = true
          throw new LimitsReadUnavailable('overflow')
        }
        this.rows++
        yield row
      }
    }.bind(this)
    return preparingWith(db, (sql) => {
      const statement = db.prepare(sql)
      return statementWith(
        statement,
        readsFrom((args) => count(statement.iterate(...args) as Iterable<Record<string, unknown>>)),
      )
    })
  }
}

export function workSearchMaterialization(page?: WorkSearchPageBudget) {
  const ledger = new LimitsMaterialization({
    rows: WORK_SEARCH_BOUNDS.ledgerRows,
    bytes: WORK_SEARCH_BOUNDS.ledgerBytes,
    cellBytes: WORK_SEARCH_BOUNDS.cellBytes,
  })
  return {
    resetLedger: () => ledger.reset(),
    assert: () => ledger.assert(),
    measured: () => ledger.measured(),
    database: (db: AppDatabase) =>
      page === undefined ? ledger.database(db) : page.database(ledger.database(db)),
  }
}

export function workSearchUnread(page: RowsUnread): RowsUnread {
  return notedInBoth(rowsUnreadOnce(), page)
}
