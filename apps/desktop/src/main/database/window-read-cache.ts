import type { PublicationEpoch } from '../../shared/data-version'
import type { LimitsWriterStamp } from './limits-checks'
import {
  checkpointMaker,
  WINDOW_CHECKPOINT_ROWS_AT_ONCE,
  type CheckpointRow,
} from '../db/window-fold-checkpoint'
import {
  A_FAILED_WINDOW_READ_WAITS_AT_MOST_MS,
  A_FAILED_WINDOW_READ_WAITS_MS,
  REMEMBERED_WINDOW_READ_MISSES,
  whyTheWorkerMissed,
  WindowReadMissed,
  WINDOW_READ_BOUNDS,
  WindowReadUnavailable,
} from './window-reads'
import {
  windowReadQuery,
  judgesReadings,
  keepsFoldsWithoutAToken,
  takesAFoldToken,
  untouchedPart,
  type WindowListingStates,
  type WindowReadQuery,
  type WindowReadResult,
  type WindowReconciliationFolds,
  type WindowRoutes,
  type WindowStoreReader,
} from './window-read-protocol'
import { sameForTheQueue, sameWindowWriter } from './window-stamps'
import type { WindowWriterStamp } from './window-writer-stamp'

/** The listing a read was asked at: the publication's epoch and sequence, and which read it is. */
type ListingReadFloor = {
  readonly epoch: PublicationEpoch
  readonly seq: number
  readonly read: number
}

interface WindowReadHost {
  windowReader(): WindowStoreReader | undefined
  windowWriterStamp():
    | (((query: WindowReadQuery) => WindowWriterStamp | null) & {
        changedOwners?: (
          before: WindowWriterStamp,
          now: WindowWriterStamp,
        ) => readonly string[] | null
        touchedOwners?: (
          before: WindowWriterStamp,
          now: WindowWriterStamp,
        ) => readonly string[] | null
      })
    | undefined
  limitsWriterStamp(): (() => LimitsWriterStamp | null) | undefined
  checkCommitted(): void
  closed(): boolean
  now(): number
  publicationEpoch(): PublicationEpoch
  publicationSeq(): number
  keepWindowFoldCheckpoint(
    madeBy: string,
    rows: readonly CheckpointRow[],
    seenAt: bigint,
  ): Promise<boolean>
}

function completeRouting(
  result: WindowReadResult,
  kept: WindowRoutes | undefined,
): WindowReadResult | undefined {
  const update =
    result.kind === 'incidents'
      ? result.routing
      : result.kind === 'publication'
        ? result.states
        : result.kind === 'routes'
          ? result
          : null
  const delta = update?.routingDelta
  if (update === null || delta === undefined) return result
  if (kept?.snapshot !== delta.base) return undefined
  const rows = new Map(kept.routes.map((row) => [row.sessionId, row]))
  for (const row of update.routes) rows.set(row.sessionId, row)
  const routes = []
  for (const id of delta.order) {
    const row = rows.get(id)
    if (row === undefined) return undefined
    routes.push(row)
  }
  if (kept.work === undefined || update.work === undefined) return undefined
  const questions = new Map(kept.work.raised)
  for (const [id, fact] of update.work.raised) questions.set(id, fact)
  const raised = []
  for (const { id } of update.work.owners) {
    const fact = questions.get(id)
    if (fact === undefined) return undefined
    raised.push([id, fact] as const)
  }
  const { routingDelta, ...snapshot } = update
  void routingDelta
  const complete = { ...snapshot, routes, work: { ...update.work, raised } }
  if (result.kind === 'incidents') return { ...result, routing: complete }
  if (result.kind === 'publication') return { ...result, states: complete }
  return complete
}

/**
 * Routes, listing and incidents each share one read in flight and keep their last answer under
 * the writer stamp it was read at, reused only while the writer has not moved.
 */
class WindowReadCache {
  constructor(private readonly host: WindowReadHost) {}

  private windowCheckpointing = false

  callers = 0
  private readonly waiters: Array<{
    resolve: () => void
    reject: (error: WindowReadUnavailable) => void
  }> = []
  /**
   * The stamp an overtaken snapshot was asked at, set only while it is composed; keptUntilItMoves
   * neither reuses nor keeps answers while it is set.
   */
  overtakenFrom: WindowWriterStamp | undefined
  get overtaken(): boolean {
    return this.overtakenFrom !== undefined
  }
  private windowFoldKept: { readonly stamp: WindowWriterStamp; readonly token: string } | undefined
  private windowReadingsJudgedAt: WindowWriterStamp | undefined
  private windowListingRead = 0
  private windowRoutesPending:
    | {
        readonly stamp: WindowWriterStamp
        readonly read: Promise<WindowReadResult>
        readonly floor?: ListingReadFloor
        readonly routingBase?: WindowRoutes
        /** Whether the worker was asked to reuse folds it kept from an earlier snapshot. */
        readonly reused: boolean
      }
    | undefined
  private windowRoutesKept:
    | {
        readonly stamp: WindowWriterStamp
        readonly result: WindowReadResult
        readonly floor?: ListingReadFloor
      }
    | undefined
  private windowListingPending:
    | {
        readonly stamp: WindowWriterStamp
        readonly read: Promise<WindowReadResult>
        readonly floor?: ListingReadFloor
        readonly routingBase?: WindowRoutes
        /** Whether the worker was asked to reuse folds it kept from an earlier snapshot. */
        readonly reused: boolean
      }
    | undefined
  private windowListingKept:
    | {
        readonly stamp: WindowWriterStamp
        readonly result: WindowReadResult
        readonly floor?: ListingReadFloor
      }
    | undefined
  private windowIncidentsPending:
    | {
        readonly stamp: WindowWriterStamp
        readonly read: Promise<WindowReadResult>
        readonly floor?: ListingReadFloor
        readonly routingBase?: WindowRoutes
        /** Whether the worker was asked to reuse folds it kept from an earlier snapshot. */
        readonly reused: boolean
      }
    | undefined
  /** A shared window read the worker failed, by kind: at which stamp, why, and until when. */
  private readonly windowReadsFailed = new Map<
    'routes' | 'listing' | 'incidents',
    {
      readonly stamp: WindowWriterStamp
      readonly missed: WindowReadMissed
      readonly wait: number
      readonly until: number
    }
  >()
  private windowIncidentsKept:
    | {
        readonly stamp: WindowWriterStamp
        readonly result: WindowReadResult
        readonly floor?: ListingReadFloor
      }
    | undefined

  sample(query: WindowReadQuery): WindowWriterStamp | null {
    const windowWriterStamp = this.host.windowWriterStamp()
    if (windowWriterStamp !== undefined) return windowWriterStamp(query)
    const stamp = this.host.limitsWriterStamp()?.() ?? null
    return stamp === null
      ? null
      : {
          writer: stamp.writer,
          revision: stamp.totalChanges,
          dataVersion: stamp.dataVersion,
          at: stamp.at,
        }
  }

  currentListing(): WindowListingStates | undefined {
    const kept = this.windowListingKept
    if (
      kept?.result.kind === 'listing' &&
      sameWindowWriter(kept.stamp, this.sample({ kind: 'listing' }))
    )
      return kept.result
  }

  /**
   * One of the window's caller slots for `read`: a caller that finds every slot held waits its turn,
   * in arrival order, and a slot is handed to the next waiter before a new caller can take it.
   */
  async withSlot<T>(read: () => Promise<T>): Promise<T> {
    if (this.host.closed()) throw new WindowReadUnavailable()
    if (this.callers >= WINDOW_READ_BOUNDS.callers) {
      await new Promise<void>((resolve, reject) => this.waiters.push({ resolve, reject }))
    } else {
      this.callers++
    }
    try {
      if (this.host.closed()) throw new WindowReadUnavailable()
      return await read()
    } finally {
      const next = this.waiters.shift()
      if (next === undefined) this.callers--
      else next.resolve()
    }
  }

  /** At quit, every caller still waiting for a slot is refused. */
  rejectWaiters(): void {
    for (const waiter of this.waiters.splice(0)) waiter.reject(new WindowReadUnavailable())
  }

  async query<T>(
    query: WindowReadQuery,
    compose: (result: WindowReadResult, floor?: ListingReadFloor, refresh?: boolean) => T,
    signal?: AbortSignal,
  ): Promise<T> {
    const reader = this.host.windowReader()
    if (reader === undefined) throw new WindowReadMissed('worker-gone')
    let rewriteSeen = false
    let waitedForIncidents = false
    for (let attempt = 0; attempt < 2; attempt++) {
      const first = this.theFirstFoldsBeingRead(query.kind)
      if (first !== undefined) await this.waitForWindowRead(first, signal).catch(() => {})
      if (this.host.closed()) throw new WindowReadUnavailable()
      if (signal?.aborted === true) throw new WindowReadUnavailable()
      const before = this.sample(query)
      if (before === null) {
        this.windowRoutesKept = undefined
        this.windowListingKept = undefined
        this.windowIncidentsKept = undefined
        this.windowFoldKept = undefined
        throw new WindowReadMissed('writer-unsampled')
      }
      const reusable =
        query.kind === 'routes' || query.kind === 'listing' || query.kind === 'incidents'
      const kept =
        query.kind === 'incidents'
          ? this.windowIncidentsKept
          : query.kind === 'listing'
            ? this.windowListingKept
            : this.windowRoutesKept
      // The standalone routes read is the same routing snapshot the incidents answer embeds.
      const readsQueue = query.kind === 'incidents' || query.kind === 'routes'
      const sameAnswer =
        readsQueue && before.queueRevision !== undefined ? sameForTheQueue : sameWindowWriter
      if (
        reusable &&
        kept !== undefined &&
        sameAnswer(kept.stamp, before) &&
        (query.kind !== 'listing' || kept.floor?.seq === this.host.publicationSeq())
      ) {
        this.host.checkCommitted()
        if (
          sameAnswer(before, this.sample(query)) &&
          (query.kind !== 'listing' || kept.floor?.seq === this.host.publicationSeq())
        )
          return compose(kept.result, kept.floor)
        continue
      }
      if (
        query.kind === 'routes' &&
        !waitedForIncidents &&
        this.windowRoutesPending === undefined
      ) {
        const incidents = this.windowIncidentsPending
        if (incidents !== undefined && sameAnswer(incidents.stamp, before)) {
          waitedForIncidents = true
          await this.waitForWindowRead(incidents.read, signal).catch(() => {})
          // Resample the shared answer without spending one of the caller's own worker attempts.
          attempt -= 1
          continue
        }
      }
      const kind =
        query.kind === 'incidents' ? 'incidents' : query.kind === 'listing' ? 'listing' : 'routes'
      const failed = reusable ? this.windowReadsFailed.get(kind) : undefined
      if (
        failed !== undefined &&
        sameWindowWriter(failed.stamp, before) &&
        this.host.now() < failed.until
      )
        throw failed.missed
      const routingBase = this.windowRoutesKept
      const previousRouting = routingBase?.result.kind === 'routes' ? routingBase.result : undefined
      const requested = (): WindowReadQuery => {
        const previous = this.windowFoldKept
        if (
          // Checkpoint and the reconciliation sweep carry their token in their own calls.
          takesAFoldToken(query) &&
          query.kind !== 'checkpoint' &&
          query.kind !== 'reconciliation-folds' &&
          // Work and Files read cold after a rewrite overtook a reused read, so the second
          // snapshot can still be composed while a writer keeps rewriting.
          (keepsFoldsWithoutAToken(query.kind) || !rewriteSeen) &&
          previous !== undefined
        ) {
          const stamp = this.host.windowWriterStamp()
          const changed = stamp?.changedOwners?.(previous.stamp, before)
          // The worker's per-conversation readings are judged by each listing, routes and incidents
          // read, so what touched them counts from the last of those reads it answered.
          let touched: readonly string[] | null | undefined
          if (judgesReadings(query.kind)) {
            const since = this.windowReadingsJudgedAt
            touched = since === undefined ? null : stamp?.touchedOwners?.(since, before)
          }
          const routingTouched =
            attempt === 0 &&
            (query.kind === 'routes' ||
              query.kind === 'incidents' ||
              query.kind === 'publication') &&
            routingBase !== undefined &&
            previousRouting?.snapshot !== undefined &&
            stamp?.changedOwners?.(routingBase.stamp, before)?.length === 0
              ? stamp?.touchedOwners?.(routingBase.stamp, before)
              : null
          if (changed != null)
            return {
              ...query,
              reuse: {
                token: previous.token,
                changed: [...changed],
                ...(touched == null ? {} : { touched: [...touched] }),
                ...(routingTouched == null || previousRouting?.snapshot === undefined
                  ? {}
                  : {
                      routing: { snapshot: previousRouting.snapshot, touched: [...routingTouched] },
                    }),
              },
            }
        }
        return query
      }
      let pending: Promise<WindowReadResult>
      let origin = before
      let floor: ListingReadFloor | undefined
      let reused: boolean
      let dispatchedRoutingBase = previousRouting
      if (reusable) {
        const key =
          query.kind === 'incidents'
            ? 'windowIncidentsPending'
            : query.kind === 'listing'
              ? 'windowListingPending'
              : 'windowRoutesPending'
        let shared = this[key]
        // A retry must be able to compose a complete reply even if the writer moves again.
        if (shared === undefined || (attempt === 1 && shared.routingBase !== undefined)) {
          const floor =
            query.kind === 'listing'
              ? {
                  epoch: this.host.publicationEpoch(),
                  seq: this.host.publicationSeq(),
                  read: ++this.windowListingRead,
                }
              : undefined
          const asked = requested()
          shared = {
            stamp: before,
            floor,
            read: reader.read(asked),
            reused: 'reuse' in asked,
            routingBase:
              'reuse' in asked && asked.reuse?.routing !== undefined ? previousRouting : undefined,
          }
          this[key] = shared
          const owned = shared
          // Settled before any caller's wait resumes, so they all find the failure remembered.
          void owned.read.then(
            () => {
              this.windowReadsFailed.delete(kind)
              // Only a read the worker answered moves the mark the next judging read counts from.
              this.windowReadingsJudgedAt = owned.stamp
            },
            (error: unknown) => this.rememberAFailedWindowRead(kind, owned.stamp, error),
          )
          void owned.read
            .finally(() => {
              if (this[key] === owned) this[key] = undefined
            })
            .catch(() => {})
        }
        pending = shared.read
        origin = shared.stamp
        floor = shared.floor
        reused = shared.reused
        dispatchedRoutingBase = shared.routingBase
      } else {
        const asked = requested()
        reused = 'reuse' in asked
        pending = reader.read(asked, signal)
      }
      let result: WindowReadResult
      try {
        result = await this.waitForWindowRead(pending, signal)
      } catch (error) {
        throw whyTheWorkerMissed(error, signal)
      }
      if (this.host.closed()) throw new WindowReadUnavailable()
      this.host.checkCommitted()
      const after = this.sample(query)
      // The worker read its snapshot after `origin`, so the owners changed since `origin` cover its
      // folds, even when a writer overtook the read.
      const folded =
        result.kind === 'incidents'
          ? result.routing
          : result.kind === 'publication'
            ? result.states
            : result
      if (folded?.kind === 'routes' || folded?.kind === 'listing')
        this.windowFoldKept =
          folded.cacheToken === undefined ? undefined : { stamp: origin, token: folded.cacheToken }
      const oneWriter =
        after !== null &&
        origin.writer === before.writer &&
        origin.writer === after.writer &&
        origin.schemaVersion === before.schemaVersion &&
        origin.schemaVersion === after.schemaVersion &&
        Number.isFinite(origin.at) &&
        Number.isFinite(before.at) &&
        Number.isFinite(after.at) &&
        origin.at <= before.at &&
        before.at <= after.at
      // A worker reusing kept folds may answer a changed owner from stale folds, so the overtaken
      // answer is refused when changedOwners reports a change or null.
      const changedOwners = this.host.windowWriterStamp()?.changedOwners
      const rewritten =
        reused &&
        after !== null &&
        changedOwners !== undefined &&
        !sameWindowWriter(origin, after) &&
        changedOwners(origin, after)?.length !== 0
      // A small read that says what it read is current when no write since its sample touched
      // any of it: a wait in the worker's queue behind others' writes is not overtaking it
      // (card 1378). Untracked writes make touchedOwners null, so the read stays overtaken.
      const deps =
        result.kind === 'work-given' ||
        result.kind === 'work-given-edges' ||
        result.kind === 'files'
          ? result.deps
          : undefined
      const touched =
        deps === undefined || after === null
          ? null
          : this.host.windowWriterStamp()?.touchedOwners?.(origin, after)
      const current =
        (sameWindowWriter(origin, before) && sameWindowWriter(origin, after)) ||
        (deps !== undefined && touched != null && !touched.some((id) => deps.includes(id)))
      // An overtaken snapshot is kept under its origin stamp so the next read asks again.
      if (rewritten) rewriteSeen = true
      // When only rows the queue skips landed meanwhile, the answer is current for these reads.
      // Keep the original stamp for readers that still compare the broader revision.
      const answers =
        current || (readsQueue && oneWriter && !rewritten && sameForTheQueue(origin, after))
      if (folded?.kind === 'routes' && folded.routingDelta !== undefined) {
        // The patch covers the stamped change set. A changed answer must be retried in full.
        const completed = answers ? completeRouting(result, dispatchedRoutingBase) : undefined
        if (completed === undefined) continue
        result = completed
      }
      if (query.kind === 'listing' && oneWriter) {
        if (rewritten) continue
        this.windowListingKept = { stamp: origin, result, floor }
        return compose(result, floor, !sameWindowWriter(origin, after))
      }
      if (answers || (oneWriter && !rewritten && attempt === 1)) {
        const stamp = current ? after! : origin
        if (query.kind === 'routes') this.windowRoutesKept = { stamp, result }
        if (query.kind === 'incidents') {
          this.windowIncidentsKept = { stamp, result }
          if (result.kind === 'incidents') this.windowRoutesKept = { stamp, result: result.routing }
        }
        if (result.kind === 'publication' && result.states !== null)
          this.windowRoutesKept = { stamp, result: result.states }
        if (answers) return compose(result)
        this.overtakenFrom = origin
        try {
          return compose(result)
        } finally {
          this.overtakenFrom = undefined
        }
      }
    }
    throw new WindowReadMissed('writer-moved')
  }

  /**
   * A read posted without a fold token makes the worker drop every fold it holds, so while
   * another read is reading the first folds, this one waits for it and reuses them.
   */
  private theFirstFoldsBeingRead(kind: WindowReadQuery['kind']) {
    if (this.windowFoldKept !== undefined) return undefined
    const pending = {
      routes: this.windowRoutesPending,
      listing: this.windowListingPending,
      incidents: this.windowIncidentsPending,
    }
    if (kind !== 'publication' && kind !== 'work-given-edges') {
      // A read of its own kind is already out: it is shared, below.
      if (
        (kind !== 'routes' && kind !== 'listing' && kind !== 'incidents') ||
        pending[kind] !== undefined
      )
        return undefined
    }
    return (pending.listing ?? pending.routes ?? pending.incidents)?.read
  }

  /**
   * Remembers a shared read the worker failed at `stamp`, for misses in
   * REMEMBERED_WINDOW_READ_MISSES only. Callers at that stamp get the same error until the wait
   * passes.
   */
  private rememberAFailedWindowRead(
    kind: 'routes' | 'listing' | 'incidents',
    stamp: WindowWriterStamp,
    error: unknown,
  ): void {
    const missed = whyTheWorkerMissed(error, undefined)
    if (!(missed instanceof WindowReadMissed) || !REMEMBERED_WINDOW_READ_MISSES.has(missed.missed))
      return
    const before = this.windowReadsFailed.get(kind)
    const wait =
      before !== undefined && sameWindowWriter(before.stamp, stamp)
        ? Math.min(before.wait * 2, A_FAILED_WINDOW_READ_WAITS_AT_MOST_MS)
        : A_FAILED_WINDOW_READ_WAITS_MS
    this.windowReadsFailed.set(kind, {
      stamp,
      missed,
      wait,
      until: this.host.now() + wait,
    })
  }

  /** Stop the caller's wait on abort; the worker still owns its native job until it settles. */
  private waitForWindowRead(
    read: Promise<WindowReadResult>,
    signal?: AbortSignal,
  ): Promise<WindowReadResult> {
    if (signal === undefined) return read
    return new Promise((resolve, reject) => {
      const cleanUp = () => signal.removeEventListener('abort', aborted)
      const aborted = () => {
        cleanUp()
        reject(new WindowReadUnavailable())
      }
      signal.addEventListener('abort', aborted, { once: true })
      void read.then(
        (result) => {
          cleanUp()
          resolve(result)
        },
        (error: unknown) => {
          cleanUp()
          reject(error)
        },
      )
      if (signal.aborted) aborted()
    })
  }

  /**
   * Rows for ledgers whose folds changed since the read are left out. Errors reach the caller.
   */
  async keepCheckpoint(): Promise<void> {
    const reader = this.host.windowReader()
    const madeBy = checkpointMaker()
    const kept = this.windowFoldKept
    const changedSince = this.host.windowWriterStamp()?.changedOwners
    if (
      reader === undefined ||
      madeBy === undefined ||
      kept === undefined ||
      changedSince === undefined ||
      this.windowCheckpointing ||
      this.host.closed()
    )
      return
    const before = this.sample({ kind: 'routes' })
    const changed = before === null ? null : changedSince(kept.stamp, before)
    if (before === null || changed === null) return
    this.windowCheckpointing = true
    try {
      const result = await reader.read({
        kind: 'checkpoint',
        reuse: { token: kept.token, changed: [...changed] },
      })
      if (result.kind !== 'checkpoint' || result.rows.length === 0 || this.host.closed()) return
      for (let at = 0; at < result.rows.length; at += WINDOW_CHECKPOINT_ROWS_AT_ONCE) {
        if (this.host.closed()) return
        // A ledger rewritten since the worker's snapshot, up to this very write, is left out.
        this.host.checkCommitted()
        const now = this.sample({ kind: 'routes' })
        if (now === null) return
        const moved = changedSince(before, now)
        if (moved === null) return
        const overtaken = new Set(moved)
        // Nothing awaited between the look and the command: this connection writes nothing in
        // between, and the store refuses the write if another connection committed since.
        if (
          !(await this.host.keepWindowFoldCheckpoint(
            madeBy,
            result.rows
              .slice(at, at + WINDOW_CHECKPOINT_ROWS_AT_ONCE)
              .filter((row) => !overtaken.has(row.sessionId)),
            now.dataVersion,
          ))
        )
          return
        await new Promise((resolve) => setImmediate(resolve))
      }
    } finally {
      this.windowCheckpointing = false
    }
  }

  /**
   * `unmoved`: after checking for other connections' commits, whether the writer stamp still
   * matches the one sampled before the read. `untouched`: for a reconciliation reply, what of it
   * read nothing written since that sample, or undefined when that cannot be told. Undefined when
   * the writer cannot be sampled, there is no reader, the host has closed, or the read throws
   * WindowReadUnavailable.
   */
  async readAtStamp(query: WindowReadQuery): Promise<
    | {
        readonly result: WindowReadResult
        unmoved(): boolean
        untouched(): WindowReconciliationFolds | undefined
      }
    | undefined
  > {
    const sampled = this.sample(query)
    const reader = this.host.windowReader()
    if (sampled === null || reader === undefined || this.host.closed()) return undefined
    let before: WindowWriterStamp = sampled
    let asked = query
    const kept = this.windowFoldKept
    // The sweep and the link read fold the same pieces the window reads keep (card 1356).
    if (
      (query.kind === 'reconciliation-folds' || query.kind === 'link-state') &&
      kept !== undefined
    ) {
      const changed = this.host.windowWriterStamp()?.changedOwners?.(kept.stamp, before)
      if (changed != null) asked = { ...query, reuse: { token: kept.token, changed: [...changed] } }
    }
    let result: WindowReadResult
    try {
      result = await reader.read(asked)
      // As on the window path, a reused link read that a fold rewrite overtook may answer a moved
      // owner from its old fold, so it is read again: once with the token and what moved since,
      // then without the token. The sweep keeps only owners nothing touched since `before`.
      for (let again = 0; query.kind === 'link-state' && 'reuse' in asked; again++) {
        this.host.checkCommitted()
        const after = this.sample(query)
        const moved =
          after === null
            ? null
            : sameWindowWriter(before, after)
              ? []
              : this.host.windowWriterStamp()?.changedOwners?.(before, after)
        if (moved != null && moved.length === 0) break
        const since =
          again === 0 && after !== null && kept !== undefined
            ? this.host.windowWriterStamp()?.changedOwners?.(kept.stamp, after)
            : null
        asked =
          since == null ? query : { ...query, reuse: { token: kept!.token, changed: [...since] } }
        if (after !== null) before = after
        result = await reader.read(asked)
      }
    } catch (error) {
      if (error instanceof WindowReadUnavailable) return undefined
      throw error
    }
    return {
      result,
      unmoved: () => {
        this.host.checkCommitted()
        return sameWindowWriter(before, this.sample(query))
      },
      untouched: () => {
        this.host.checkCommitted()
        const now = this.sample(query)
        const touched =
          now === null ? null : this.host.windowWriterStamp()?.touchedOwners?.(before, now)
        return result.kind !== 'reconciliation-folds' || touched == null
          ? undefined
          : untouchedPart(result, new Set(touched))
      },
    }
  }

  async readActivity(input: { from: number; to: number }): Promise<WindowReadResult> {
    const reader = this.host.windowReader()
    if (reader === undefined || this.host.closed()) throw new WindowReadUnavailable()
    return reader.read(windowReadQuery.parse({ kind: 'activity', ...input }))
  }

  /** Forgets every kept answer and the fold token; reads in flight are left to settle. */
  forgetKept(): void {
    this.windowRoutesKept = undefined
    this.windowListingKept = undefined
    this.windowIncidentsKept = undefined
    this.windowFoldKept = undefined
  }

  incidentsPending(): boolean {
    return this.windowIncidentsPending !== undefined
  }

  /** What is held now: the kept incidents and routes answers, and how many shared reads are in flight. */
  held(): {
    readonly incidents: WindowReadResult | undefined
    readonly routes: WindowReadResult | undefined
    readonly pending: number
  } {
    return {
      incidents: this.windowIncidentsKept?.result,
      routes: this.windowRoutesKept?.result,
      pending:
        Number(this.windowRoutesPending !== undefined) +
        Number(this.windowListingPending !== undefined) +
        Number(this.windowIncidentsPending !== undefined),
    }
  }
}

export { type ListingReadFloor, WindowReadCache, type WindowReadHost }
