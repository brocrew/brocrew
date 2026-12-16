import { AsyncLocalStorage } from 'node:async_hooks'
import { readWindowFact } from '../database/window-work-reading'
import type { SessionStore } from './session-store'
import { readWindowFact } from '../database/window-work-reading'
import type { RowsUnread } from '../../shared/rows-unread'
import { readWindowFact } from '../database/window-work-reading'
import type {
  RoutingReading,
  WindowRoutes,
  WindowListingStates,
} from '../database/window-read-protocol'
import { WindowReadUnavailable } from '../database/window-reads'
import { readWindowFact } from '../database/window-work-reading'
import type { WindowFact, WindowWorkReading } from '../database/window-work-reading'

type Reading = {
  active: boolean
  readonly snapshot: WindowRoutes | WindowListingStates
  readonly routes: ReadonlyMap<string, RoutingReading>
  readonly work?: {
    owners: ReadonlyMap<string, WindowWorkReading['owners'][number]>
    names: ReadonlyMap<string, ReadonlyMap<string, WindowWorkReading['namesUnder'][number][2]>>
    raised: ReadonlyMap<string, WindowWorkReading['raised'][number][1]>
    askers: ReadonlyMap<string, ReadonlySet<string>>
  }
}

/** Scopes a validated worker routing snapshot to one synchronous window answer. */
export class WindowRoutingReads {
  private readonly context = new AsyncLocalStorage<Reading>()
  /** Each snapshot's routes by conversation, built once for as long as the snapshot is kept. */
  private readonly indexed = new WeakMap<
    WindowRoutes | WindowListingStates,
    ReadonlyMap<string, RoutingReading>
  >()
  private readonly workIndexed = new WeakMap<
    WindowRoutes | WindowListingStates,
    NonNullable<Reading['work']>
  >()

  get active(): boolean {
    return this.context.getStore()?.active === true
  }

  startedHereCounts(): WindowListingStates['startedHereCounts'] | undefined {
    const reading = this.context.getStore()
    return reading?.active && reading.snapshot.kind === 'listing'
      ? reading.snapshot.startedHereCounts
      : undefined
  }

  askersOf(parent: string): ReadonlySet<string> | undefined {
    const reading = this.context.getStore()
    if (!reading?.active) return undefined
    if (reading.work === undefined) throw new WindowReadUnavailable()
    return reading.work.askers.get(parent) ?? new Set()
  }

  private fact<T>(fact: WindowFact<T>, unread?: RowsUnread): T {
    return readWindowFact(fact, unread)
  }

  private owner(id: string): WindowWorkReading['owners'][number] | undefined {
    const reading = this.context.getStore()
    if (!reading?.active) return undefined
    if (reading.work === undefined) throw new WindowReadUnavailable()
    return (
      reading.work.owners.get(id) ?? {
        id,
        rootless: false,
        openWork: { value: [], skipped: [] },
        given: { value: [], skipped: [] },
        naming: { value: { named: null, waitingOnPurpose: null }, skipped: [] },
      }
    )
  }

  openWork(id: string) {
    const owner = this.owner(id)
    if (owner === undefined) return undefined
    if (owner.openWork.skipped.length !== 0) throw new WindowReadUnavailable()
    return this.fact(owner.openWork)
  }

  rootless(id: string): boolean | undefined {
    return this.owner(id)?.rootless
  }

  given(id: string, unread?: RowsUnread) {
    const owner = this.owner(id)
    return owner === undefined ? undefined : this.fact(owner.given, unread)
  }

  naming(id: string, unread?: RowsUnread) {
    const owner = this.owner(id)
    return owner === undefined ? undefined : this.fact(owner.naming, unread)
  }

  raised(id: string, unread?: RowsUnread) {
    const reading = this.context.getStore()
    if (!reading?.active) return undefined
    if (reading.work === undefined) throw new WindowReadUnavailable()
    const raised = reading.work.raised.get(id)
    return new Map(raised === undefined ? [] : this.fact(raised, unread))
  }

  queue<K extends keyof NonNullable<WindowWorkReading['queue']>>(
    kind: K,
    unread: RowsUnread,
  ): NonNullable<WindowWorkReading['queue']>[K]['value'] | undefined {
    const reading = this.context.getStore()
    if (!reading?.active) return undefined
    if (reading.snapshot.work?.queue === undefined) throw new WindowReadUnavailable()
    return this.fact<NonNullable<WindowWorkReading['queue']>[K]['value']>(
      reading.snapshot.work.queue[kind],
      unread,
    )
  }

  instructionAskers(unread: RowsUnread) {
    const reading = this.context.getStore()
    if (!reading?.active) return undefined
    if (reading.snapshot.work === undefined) throw new WindowReadUnavailable()
    return this.fact(reading.snapshot.work.instructionAskers, unread)
  }

  run<T>(snapshot: WindowRoutes | WindowListingStates, answer: () => T): T {
    let routes = this.indexed.get(snapshot)
    if (routes === undefined) {
      routes = new Map(snapshot.routes.map((row) => [row.sessionId, row]))
      this.indexed.set(snapshot, routes)
    }
    let work = this.workIndexed.get(snapshot)
    if (work === undefined && snapshot.work !== undefined) {
      const names = new Map<string, Map<string, WindowWorkReading['namesUnder'][number][2]>>()
      for (const [owner, piece, name] of snapshot.work.namesUnder) {
        let own = names.get(owner)
        if (own === undefined) names.set(owner, (own = new Map()))
        own.set(piece, name)
      }
      const askers = new Map<string, Set<string>>()
      for (const { asker, parent } of snapshot.work.routedTo) {
        let from = askers.get(parent)
        if (from === undefined) askers.set(parent, (from = new Set()))
        from.add(asker)
      }
      work = {
        owners: new Map(snapshot.work.owners.map((owner) => [owner.id, owner])),
        names,
        raised: new Map(snapshot.work.raised),
        askers,
      }
      this.workIndexed.set(snapshot, work)
    }
    const reading: Reading = { active: true, snapshot, routes, work }
    try {
      return this.context.run(reading, answer)
    } finally {
      // Async work scheduled by the answer must not inherit its now-finished snapshot.
      reading.active = false
    }
  }

  store(original: SessionStore): SessionStore {
    const current = (): Reading | undefined => {
      const reading = this.context.getStore()
      return reading?.active ? reading : undefined
    }
    const skipped = (reading: Reading, unread?: RowsUnread): void => {
      if (unread === undefined) return
      for (const row of reading.routes.values())
        for (const ordinal of row.skipped) unread.in(row.sessionId)(ordinal)
    }
    return new Proxy(original, {
      get: (store, key) => {
        if (key === 'workThatNames')
          return (id: string, unread?: RowsUnread) =>
            this.naming(id, unread)?.named ??
            (current() === undefined ? store.workThatNames(id, unread) : null)
        if (key === 'workThatNamesUnder')
          return (id: string, piece: string, unread?: RowsUnread) => {
            const reading = current()
            if (reading === undefined) return store.workThatNamesUnder(id, piece, unread)
            const named = reading.work?.names.get(id)?.get(piece)
            return named === undefined ? this.naming(id, unread)!.named : this.fact(named, unread)
          }
        if (key === 'whoRoutedToWhom')
          return (parents?: readonly string[]) => {
            const reading = current()
            if (reading === undefined) return store.whoRoutedToWhom(parents)
            if (reading.snapshot.work === undefined) throw new WindowReadUnavailable()
            return reading.snapshot.work.routedTo.filter(
              (one) => parents === undefined || parents.includes(one.parent),
            )
          }
        if (key === 'routedRequestsOf')
          return (sessionId: string, unread?: RowsUnread) => {
            const reading = current()
            if (reading === undefined) return store.routedRequestsOf(sessionId, unread)
            const row = reading.routes.get(sessionId)
            if (unread !== undefined && row !== undefined)
              for (const ordinal of row.skipped) unread.in(sessionId)(ordinal)
            return row?.requests ?? []
          }
        if (key === 'questionsAPersonMustAnswer')
          return (unread?: RowsUnread) => {
            const reading = current()
            if (reading === undefined) return store.questionsAPersonMustAnswer(unread)
            skipped(reading, unread)
            if (!('questions' in reading.snapshot)) throw new WindowReadUnavailable()
            return reading.snapshot.questions
          }
        if (key === 'decisionsAwaitingAPerson')
          return (unread?: RowsUnread) => {
            const reading = current()
            if (reading === undefined) return store.decisionsAwaitingAPerson(unread)
            skipped(reading, unread)
            if (!('decisions' in reading.snapshot)) throw new WindowReadUnavailable()
            return reading.snapshot.decisions
          }
        const value: unknown = Reflect.get(store, key, store)
        return typeof value === 'function' ? value.bind(store) : value
      },
    })
  }
}
