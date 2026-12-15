import type { WindowLinkState } from '../database/window-read-protocol'
import type { WindowFact } from '../database/window-work-reading'
import type { RowsUnread } from '../../shared/rows-unread'
import type { QuestionLedger } from './work-records'

/** Canonical target folds from one validated worker snapshot. */
export class LinkStateReads {
  private readonly ledgers: Map<string, WindowLinkState['ledgers'][number][1]>
  constructor(readonly snapshot: WindowLinkState) {
    this.ledgers = new Map(snapshot.ledgers)
  }

  private value<T>(fact: WindowFact<T>, unread?: RowsUnread): T {
    for (const [id, rows] of fact.skipped) for (const row of rows) unread?.in(id)(row)
    return fact.value
  }

  ledger(id: string, unread?: RowsUnread): QuestionLedger {
    const fact = this.ledgers.get(id)
    if (fact === undefined) throw new Error('The link ledger was not prepared.')
    const value = this.value(fact, unread)
    return { routings: value.routings, raised: new Map(value.raised) }
  }

  given(unread: RowsUnread) {
    return this.value(this.snapshot.given, unread)
  }
}
