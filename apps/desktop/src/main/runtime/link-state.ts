import { readWindowFact, type WindowLinkState } from '../database/index'
import type { RowsUnread } from '../../shared/rows-unread'
import type { QuestionLedger } from './work-records'

/** Canonical target folds from one validated worker snapshot. */
export class LinkStateReads {
  private readonly ledgers: Map<
    string,
    { fact: WindowLinkState['ledgers'][number][1]; value: QuestionLedger }
  >
  constructor(readonly snapshot: WindowLinkState) {
    this.ledgers = new Map(
      snapshot.ledgers.map(([id, fact]) => [
        id,
        { fact, value: { routings: fact.value.routings, raised: new Map(fact.value.raised) } },
      ]),
    )
  }

  askersOf(parent: string): ReadonlySet<string> {
    return new Set(
      this.snapshot.routedTo.filter((one) => one.parent === parent).map((one) => one.asker),
    )
  }

  ledger(id: string, unread?: RowsUnread): QuestionLedger {
    const kept = this.ledgers.get(id)
    if (kept === undefined) throw new Error('The link ledger was not prepared.')
    readWindowFact(kept.fact, unread)
    return kept.value
  }

  given(unread: RowsUnread) {
    return readWindowFact(this.snapshot.given, unread)
  }
}
