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
  type WindowReadQuery,
  type WindowReadResult,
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

/**
 * What the host supplies that this cache does not own: the worker reader, the writer's stamps, its
 * commit check, whether it has closed, its clock and its publication.
 */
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

/**
 * The window reads the worker serves, as this app keeps them: one shared read in flight per kind,
 * the last answer per kind under the writer stamp it was read at, the fold token a next read may
 * reuse, and a failed read remembered for a while at its stamp. A kept answer is reused only while
 * the writer has not moved. Moved out of RuntimeHost unchanged: the same answers at the same stamps.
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
   * While a window answer is composed from a worker snapshot a writer overtook, the writer stamp it
   * was asked for at: its facts are older than the current versions, so nothing kept at those
   * versions is read or written.
   */
  overtakenFrom: WindowWriterStamp | undefined
  get overtaken(): boolean {
    return this.overtakenFrom !== undefined
  }
  private windowFoldKept: { readonly stamp: WindowWriterStamp; readonly token: string } | undefined
  /** When the last incidents read was asked: the worker's kept readings are as of then or later. */
  private windowIncidentsAskedAt: WindowWriterStamp | undefined
  private windowListingRead = 0
  private windowRoutesPending:
    | {
        readonly stamp: WindowWriterStamp
        readonly read: Promise<WindowReadResult>
        readonly floor?: ListingReadFloor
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
          watcher: 0,
          revision: stamp.totalChanges,
          dataVersion: stamp.dataVersion,
          at: stamp.at,
        }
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
      // Hand over the slot before a new caller can take it.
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
    // Set when an attempt's reused folds were overtaken by a rewrite; Work and Files then read cold.
    let rewriteSeen = false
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
      if (
        reusable &&
        kept !== undefined &&
        sameWindowWriter(kept.stamp, before) &&
        (query.kind !== 'listing' || kept.floor?.seq === this.host.publicationSeq())
      ) {
        this.host.checkCommitted()
        if (
          sameWindowWriter(before, this.sample(query)) &&
          (query.kind !== 'listing' || kept.floor?.seq === this.host.publicationSeq())
        )
          return compose(kept.result, kept.floor)
        continue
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
      const requested = (): WindowReadQuery => {
        const previous = this.windowFoldKept
        if (
          (query.kind === 'routes' ||
            query.kind === 'listing' ||
            query.kind === 'publication' ||
            query.kind === 'incidents' ||
            // Work and Files read cold after a rewrite overtook a reused read, so the second
            // snapshot can still be composed while a writer keeps rewriting.
            ((query.kind === 'work-given' || query.kind === 'files') && !rewriteSeen)) &&
          previous !== undefined
        ) {
          const stamp = this.host.windowWriterStamp()
          const changed = stamp?.changedOwners?.(previous.stamp, before)
          // Incident readings are kept from one incidents read to the next, so what touched them
          // counts from the last incidents read asked.
          let touched: readonly string[] | null | undefined
          if (query.kind === 'incidents') {
            const since = this.windowIncidentsAskedAt
            touched = since === undefined ? null : stamp?.touchedOwners?.(since, before)
          }
          if (changed != null)
            return {
              ...query,
              reuse: {
                token: previous.token,
                changed: [...changed],
                ...(touched == null ? {} : { touched: [...touched] }),
              },
            }
        }
        return query
      }
      let pending: Promise<WindowReadResult>
      let origin = before
      let floor: ListingReadFloor | undefined
      let reused: boolean
      if (reusable) {
        const key =
          query.kind === 'incidents'
            ? 'windowIncidentsPending'
            : query.kind === 'listing'
              ? 'windowListingPending'
              : 'windowRoutesPending'
        let shared = this[key]
        if (shared === undefined) {
          const floor =
            query.kind === 'listing'
              ? {
                  epoch: this.host.publicationEpoch(),
                  seq: this.host.publicationSeq(),
                  read: ++this.windowListingRead,
                }
              : undefined
          const asked = requested()
          shared = { stamp: before, floor, read: reader.read(asked), reused: 'reuse' in asked }
          this[key] = shared
          const owned = shared
          // Settled before any caller's wait resumes, so they all find the failure remembered.
          void owned.read.then(
            () => {
              this.windowReadsFailed.delete(kind)
              // Only a read the worker answered moves the mark the next incidents read counts from.
              if (kind === 'incidents') this.windowIncidentsAskedAt = owned.stamp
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
      // The same writer and schema throughout: a consistent snapshot, at most one read behind.
      const oneWriter =
        after !== null &&
        origin.writer === before.writer &&
        origin.writer === after.writer &&
        origin.watcher === before.watcher &&
        origin.watcher === after.watcher &&
        origin.schemaVersion === before.schemaVersion &&
        origin.schemaVersion === after.schemaVersion &&
        Number.isFinite(origin.at) &&
        Number.isFinite(before.at) &&
        Number.isFinite(after.at) &&
        origin.at <= before.at &&
        before.at <= after.at
      // A worker that reused its kept folds answers an owner rewritten after `origin` from them, so
      // its overtaken snapshot is composed only when the writer appended and rewrote no owner.
      const changedOwners = this.host.windowWriterStamp()?.changedOwners
      const rewritten =
        reused &&
        after !== null &&
        changedOwners !== undefined &&
        !sameWindowWriter(origin, after) &&
        changedOwners(origin, after)?.length !== 0
      if (query.kind === 'listing' && oneWriter) {
        if (rewritten) continue
        this.windowListingKept = { stamp: origin, result, floor }
        return compose(result, floor, !sameWindowWriter(origin, after))
      }
      const current = sameWindowWriter(origin, before) && sameWindowWriter(origin, after)
      // A writer that moves during every read still gets the last snapshot, kept under its origin
      // so the next read asks again; a refused publication would ask again at once. Leads alone
      // stay refused: a thread reopened from them must not miss a row, and reopens without them.
      if (rewritten) rewriteSeen = true
      // Only rows the queue never reads landed meanwhile: an incidents reading answers as current,
      // and is kept under its origin, since other readings of the same snapshot do read them.
      const answers =
        current ||
        (query.kind === 'incidents' && oneWriter && !rewritten && sameForTheQueue(origin, after))
      if (answers || (query.kind !== 'leads' && oneWriter && !rewritten && attempt === 1)) {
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
   * A read posted with no fold token drops every fold the worker holds. While another kind is still
   * reading the first folds, a read that would drop them waits for it and reuses them.
   */
  private theFirstFoldsBeingRead(kind: WindowReadQuery['kind']) {
    if (this.windowFoldKept !== undefined) return undefined
    const pending = {
      routes: this.windowRoutesPending,
      listing: this.windowListingPending,
      incidents: this.windowIncidentsPending,
    }
    if (kind !== 'publication' && kind !== 'routes' && kind !== 'listing' && kind !== 'incidents')
      return undefined
    // A read of its own kind is already out: it is shared, below.
    if (kind !== 'publication' && pending[kind] !== undefined) return undefined
    return (pending.listing ?? pending.routes ?? pending.incidents)?.read
  }

  /**
   * Remembers a shared read the worker failed at `stamp`, so callers at that
   * stamp receive the same error until its wait passes, and the next asks again.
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
   * Keeps the window reader's folds, so the next start folds only the ledgers that moved since. The
   * worker gives the folds it kept under the current token; a ledger rewritten while it answered is
   * left out, and its fold is kept next time. A checkpoint not kept costs one full fold at start.
   * A failure is the caller's to report.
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
   * One read at the writer stamp it starts at, and `unmoved`: whether the writer is still there,
   * after any commit the caller made is heard. `undefined` when the writer cannot be sampled, there
   * is no reader, the host has closed, or the read was refused.
   */
  async readAtStamp(
    query: WindowReadQuery,
  ): Promise<{ readonly result: WindowReadResult; unmoved(): boolean } | undefined> {
    const before = this.sample(query)
    const reader = this.host.windowReader()
    if (before === null || reader === undefined || this.host.closed()) return undefined
    let asked = query
    const kept = this.windowFoldKept
    if (query.kind === 'reconciliation-folds' && kept !== undefined) {
      const changed = this.host.windowWriterStamp()?.changedOwners?.(kept.stamp, before)
      if (changed != null) asked = { ...query, reuse: { token: kept.token, changed: [...changed] } }
    }
    let result: WindowReadResult
    try {
      result = await reader.read(asked)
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
    }
  }

  /** Reads the recent activity between two instants off the worker. */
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

  /** Whether a shared incidents read is in flight. */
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
