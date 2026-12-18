import { readWindowFact, routedAskersByParent, type WindowLinkState } from '../database/index'
import type { RowsUnread } from '../../shared/rows-unread'
import type { QuestionLedger } from './work-records'

/**
 * Canonical target folds from one validated worker snapshot. `current` is false when a write
 * overtook the read: the answer is still given, but nothing kept from it.
 */
export class LinkStateReads {
  private readonly ledgers: Map<
    string,
    { fact: WindowLinkState['ledgers'][number][1]; value: QuestionLedger }
  >
  private readonly askers: Map<string, Set<string>>
  constructor(
    readonly snapshot: WindowLinkState,
    readonly current = true,
  ) {
    this.askers = routedAskersByParent(snapshot.routedTo)
    this.ledgers = new Map(
      snapshot.ledgers.map(([id, fact]) => [
        id,
        { fact, value: { routings: fact.value.routings, raised: new Map(fact.value.raised) } },
      ]),
    )
  }

  askersOf(parent: string, held?: ReadonlySet<string>): ReadonlySet<string> {
    const current = this.askers.get(parent) ?? new Set<string>()
    if (held === undefined) return current
    return new Set([...held].filter((asker) => current.has(asker)).concat([...current]))
  }

  ledger(id: string, unread?: RowsUnread): QuestionLedger {
    const kept = this.ledgers.get(id)
    if (kept === undefined) throw new Error('The link ledger was not prepared.')
    readWindowFact(kept.fact, unread)
    return kept.value
  }

  named(unread: RowsUnread) {
    if (this.snapshot.named === null) throw new Error('The link name was not prepared.')
    return readWindowFact(this.snapshot.named, unread)
  }

  given(unread: RowsUnread) {
    return readWindowFact(this.snapshot.given, unread)
  }
}
