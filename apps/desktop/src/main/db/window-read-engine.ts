import { openWorkerReader, type AppDatabase, type AppStatement } from './connection'
import { preparingWith, registeringOnce, statementWith } from './statements'
import { findTargetPosition } from './target-history'
import { randomUUID } from 'node:crypto'
import type { SnapshotFoldAnswers } from './ledger-fold-state'
import { windowFoldCache } from './window-fold-cache'
import { checkpointRowsOf, foldHeads, seedFromCheckpoint } from './window-fold-checkpoint'
import {
  counted,
  skippedRowCollector,
  stateWork,
  openGivenWork,
  keptRouted,
  readWindowWork,
  projectWindowPieces,
  type WholeTableReadings,
  type WindowWorkReading,
  type WindowPieces,
} from '../database/window-work-reading'
import { recentActivity } from './recent-activity'
import { createSessionStore, type SessionStore } from './session-store'
import { rowsUnreadOnce, type RowsUnread } from '../../shared/rows-unread'
import { readTheForestFirst } from '../database/forest-first-read'
import { readWorkUnder } from './work-under'
import type { PieceRow, StatusLine } from '../../shared/task-contracts'
import { TASK_IS_OPEN } from '../../shared/work-report-contracts'
import { countedBy, howAPieceEnded, listedOf } from '../../shared/listed-work'
import {
  windowReadQuery,
  judgesReadings,
  keepsFolds as readKeepsFolds,
  recordedReadKey,
  type RecordedRead,
  type RoutingReading,
  type IncidentReading,
  type IncidentFact,
  type SkippedRow,
  type WindowReadQuery,
  type WindowReadResult,
  type WindowRoutes,
  type WholeFoldsMade,
  type WindowListingStates,
} from '../database/window-read-protocol'
import { WindowReadUnavailable } from '../database/window-reads'

/** A read with an older or unknown token is cold. */
const TOKENS_KEPT = 256
/** A queued read can still name a base after two other routing replies advance it. */
const ROUTING_SNAPSHOTS_KEPT = 3

interface RoutingSnapshot {
  readonly snapshot: string
  readonly routes: ReadonlyMap<string, RoutingReading>
  readonly raised: ReadonlyMap<string, WindowWorkReading['raised'][number]>
}

function withoutBrief<T extends { brief: unknown }>({ brief: _brief, ...row }: T) {
  void _brief
  return row
}

function noteOwnerSkips(sessionId: string, skipped: Set<SkippedRow>): RowsUnread {
  const unread = rowsUnreadOnce()
  return {
    in: (id) => (ordinal) => {
      if (id !== sessionId) throw new WindowReadUnavailable()
      skipped.add(ordinal)
      unread.in(id)(ordinal)
    },
    get count() {
      return unread.count
    },
    get ledgersSkipped() {
      return unread.ledgersSkipped
    },
  }
}

function reconciliationWorkFromOpenPieces(
  store: SessionStore,
  sessionId: string,
  pieces: ReturnType<SessionStore['openPiecesOf']>,
  unread: RowsUnread,
) {
  // Reuse the open-piece fold already read for this owner.
  return store.reconciliationWork(new Set([sessionId]), unread, (owner) => {
    if (owner !== sessionId) throw new WindowReadUnavailable()
    return pieces
  })
}

/** A read's value and the ids its statements were bound to; no `deps` when they cannot say. */
type BoundRead = <T>(read: () => T) => { readonly value: T; readonly deps?: readonly string[] }

/**
 * A read that throws is left out of `all`. A missing given-work fact makes the host defer the
 * reconciliation group; other missing facts may be read locally. With `bound` noting what
 * each read read, it carries those ids, for the host to judge it again after a write.
 */
function recordReconciliationReads(
  store: SessionStore,
  checkCancelled: () => void,
  bound: BoundRead = (read) => ({ value: read() }),
) {
  const all: RecordedRead[] = []
  const values = new Map<string, unknown>()
  const record = <T>(parts: readonly unknown[], read: (unread: RowsUnread) => T): T | undefined => {
    const key = recordedReadKey(parts)
    if (values.has(key)) return values.get(key) as T
    checkCancelled()
    const skipped: [string, SkippedRow][] = []
    const counts = rowsUnreadOnce()
    const unread: RowsUnread = {
      in: (session) => (ordinal) => {
        skipped.push([session, ordinal])
        counts.in(session)(ordinal)
      },
      get count() {
        return counts.count
      },
      get ledgersSkipped() {
        return counts.ledgersSkipped
      },
    }
    try {
      const { value, deps } = bound(() => read(unread))
      values.set(key, value)
      all.push({ key, value, skipped, ...(deps === undefined ? {} : { deps }) })
      return value
    } catch {
      checkCancelled()
      return undefined
    }
  }
  return {
    all,
    /** What a question to a person shows of its asker's work. */
    forAsker(sessionId: string, piece: string | null): void {
      record(['workAnAskerShows', sessionId, piece], (unread) =>
        store.workAnAskerShows(sessionId, piece, unread),
      )
    },
    forHolder(
      sessionId: string,
      pieces: ReturnType<SessionStore['openPiecesOf']>,
      work: ReturnType<SessionStore['reconciliationWork']>,
      cutTurn: string | undefined,
    ): void {
      // Only when `cutTurn` is the holder's newest turn with a driven set; otherwise left to the
      // host.
      if (cutTurn !== undefined)
        record(['reconciliationDrivenByTurn', sessionId, cutTurn], () => {
          if (typeof store.reconciliationCut(sessionId, cutTurn) !== 'number')
            throw new WindowReadUnavailable()
          const { newestTurn, driven } = store.reconciliationPieces(sessionId, rowsUnreadOnce())
          if (newestTurn !== cutTurn || driven === null) throw new WindowReadUnavailable()
          return driven
        })
      // What the holder gave that is still open, for its wait: folded here, not on the main thread.
      record(['piecesGivenBy', sessionId, 'open'], (unread) =>
        store.piecesGivenBy(sessionId, unread, 'open').map(withoutBrief),
      )
      const episode = record(['providerFailureEpisode', sessionId], () =>
        store.providerFailureEpisode(sessionId),
      )
      if (typeof episode === 'object')
        for (const asker of new Set(episode.asks.map((one) => one.asker)))
          record(['routedRequestsOf', asker], (unread) => store.routedRequestsOf(asker, unread))
      const receipts = record(['reconciliationReceiptsForOwner', sessionId], () =>
        store.reconciliationReceiptsForOwner(sessionId),
      )
      for (const receipt of receipts ?? [])
        if (receipt.kind === 'provider-turn-failed' && receipt.outcome === 'planned')
          record(['providerFailureNoticeProgress', receipt.target, receipt.messageId], () =>
            store.providerFailureNoticeProgress(receipt.target, receipt.messageId),
          )
      for (const row of work) {
        let line: StatusLine | null | undefined
        try {
          line =
            (row.parent === null ? store.rootLines(row.piece).statusLine : undefined) ??
            pieces.find((one) => one.piece === row.piece)?.statusLine
        } catch {
          checkCancelled()
          continue
        }
        const on = line?.waiting === true ? line.on : undefined
        if (on === undefined) continue
        if (on.kind === 'agent' && 'piece' in on) {
          const target = record(['workById', on.piece], () => store.workById(on.piece))
          if (target != null && target.parent !== null)
            record(['piecesOwnedBy', target.owner], (unread) =>
              store.piecesOwnedBy(target.owner, unread),
            )
        } else if (on.kind === 'person' || (on.kind === 'agent' && 'request' in on))
          for (const id of new Set([sessionId, row.givenBy, line?.by]))
            if (typeof id === 'string')
              record(['routedRequestsOf', id], (unread) => store.routedRequestsOf(id, unread))
      }
    },
  }
}

/** The folds one read made whole, by fold kind and conversation. */
function aWholeFoldTally() {
  let folds = 0
  let ms = 0
  const each = new Map<string, [kind: string, sessionId: string, ms: number]>()
  return {
    note(kind: string, sessionId: string, took: number): void {
      folds++
      ms += took
      const key = `${kind}\u0000${sessionId}`
      const one = each.get(key)
      if (one === undefined) each.set(key, [kind, sessionId, took])
      else one[2] += took
    },
    made(): WholeFoldsMade | undefined {
      if (folds === 0) return undefined
      const top = [...each.values()].sort((a, b) => b[2] - a[2]).slice(0, 3)
      return {
        folds,
        ms: Math.round(ms),
        top: top.map(([kind, sessionId, took]) => [kind, sessionId, Math.round(took)]),
      }
    },
  }
}

/** Marks a reading one of whose statements was bound to no id: it may read anyone's rows. */
const UNBOUND = '\u0000unbound'

interface Kept<T> {
  readonly value: T
  readonly deps: ReadonlySet<string>
}
/**
 * One conversation's kept readings: its incident reading with the projection made from its
 * reconciliation pieces, and its projections for the routes and listing reads (card 1360).
 */
interface OwnerReadings {
  incident?: Kept<{ readonly reading: IncidentReading; readonly projected: WindowPieces }>
  pieces?: Kept<WindowPieces>
  listed?: Kept<WindowPieces>
}
const FACETS = ['incident', 'pieces', 'listed'] as const

/** A row whose columns are all text, numbers or null: a copy of it shares nothing mutable. */
const scalarRow = (row: unknown): row is Record<string, string | number | null> =>
  row !== null &&
  typeof row === 'object' &&
  !Array.isArray(row) &&
  Object.values(row).every(
    (value) => value === null || typeof value === 'string' || typeof value === 'number',
  )

export class WindowReadEngine {
  private readonly db: AppDatabase
  private wholeFolds = aWholeFoldTally()
  private readonly answers: SnapshotFoldAnswers = windowFoldCache(undefined, (kind, id, ms) =>
    this.wholeFolds.note(kind, id, ms),
  )
  private cacheToken: string | undefined
  /**
   * Every fold kept since was read at or after a token's snapshot, so the caller's `changed` list
   * covers them.
   */
  private readonly tokensGiven = new Set<string>()
  /**
   * Kept while each table's stamp is unchanged; cold reads and failures drop them.
   */
  private readonly wholeTables: WholeTableReadings = {}
  private readonly routing: RoutingSnapshot[] = []
  /** While one conversation's incident reading is made, the ids its statements are bound to. */
  private asking: Set<string> | undefined
  /**
   * Each conversation's readings, each kept with the strings its statements were bound to. A
   * listing, routes or incidents read drops one when `touched` or `changed` names a bound string;
   * a cold read drops all.
   */
  private readonly readings = new Map<string, OwnerReadings>()

  /**
   * Every statement the reads compile, by its SQL, for as long as the connection is open (cards 1648
   * and 1713). Each read makes a store of its own, which would compile about 230 of them again: a
   * quarter of this thread's time. No SQL here is put together from ids or counts, so a longer
   * history keeps no more statements. SQLite itself compiles a kept one again when another connection
   * has changed the schema.
   */
  private readonly statements = new Map<string, AppStatement>()
  /** What each read's store is made on. */
  private readonly connection: AppDatabase

  /**
   * Without `madeBy` a cold read seeds nothing from the checkpoint, and a checkpoint read returns
   * no rows.
   */
  constructor(
    file: string,
    private readonly madeBy?: string,
  ) {
    this.db = openWorkerReader(file, 'window-reader', () => new WindowReadUnavailable())
    this.connection = registeringOnce(this.db)
  }

  /** The kept statement for `sql`, or one of its own for a use while the kept one is being read. */
  private statementOf(sql: string): AppStatement {
    const kept = this.statements.get(sql)
    if (kept?.busy === false) return kept
    const made = this.db.prepare(sql)
    if (kept === undefined) this.statements.set(sql, made)
    return made
  }

  read(input: WindowReadQuery, abandoned: () => boolean = () => false): WindowReadResult {
    // A read that threw part way can leave `asking` set; clear it.
    this.asking = undefined
    this.wholeFolds = aWholeFoldTally()
    const query = windowReadQuery.parse(input)
    const keepsFolds = readKeepsFolds(query)
    const reuse = 'reuse' in query ? query.reuse : undefined
    let cold = false
    if (keepsFolds) {
      if (reuse === undefined || !this.tokensGiven.has(reuse.token)) {
        this.answers.clear()
        this.cacheToken = undefined
        this.readings.clear()
        this.forgetWholeTables()
        cold = true
      } else {
        if (reuse.changed.length > 0) delete this.wholeTables.routed
        for (const answers of this.answers.values())
          for (const owner of reuse.changed) answers.delete(owner)
        // Other reads keep the readings as they are, for the next read that judges them.
        const touched = reuse.touched
        if (!judgesReadings(query.kind)) {
          // Neither used nor dropped.
        } else if (touched === undefined) this.readings.clear()
        else {
          const moved = [...new Set([...touched, ...reuse.changed])]
          if (moved.length > 0)
            for (const [owner, kept] of this.readings) {
              for (const facet of FACETS) {
                const deps = kept[facet]?.deps
                if (deps !== undefined && moved.some((id) => deps.has(id))) delete kept[facet]
              }
              if (FACETS.every((facet) => kept[facet] === undefined)) this.readings.delete(owner)
            }
        }
      }
    }
    let refused: WindowReadUnavailable | undefined
    const checkCancelled = () => {
      if (refused !== undefined) throw refused
      if (!abandoned()) return
      refused = new WindowReadUnavailable('failed', 'cancelled')
      throw refused
    }
    // One snapshot: a repeated `get` with the same SQL and all-string arguments reuses the row;
    // noteRead still runs on every call.
    const rowsRead = new Map<string, Record<string, string | number | null> | undefined>()
    const cancellable = preparingWith(this.connection, (sql) => {
      // Compiled here, so SQL that cannot be compiled is refused where it is prepared.
      const statement = () => this.statementOf(sql)
      const compiled = statement()
      const noteRead = (args: unknown[]) => this.noteRead(args)
      return statementWith(compiled, {
        all: (...args: unknown[]) => {
          noteRead(args)
          const result: unknown[] = []
          for (const row of statement().iterate(...args)) {
            checkCancelled()
            result.push(row)
          }
          return result
        },
        get: (...args: unknown[]) => {
          noteRead(args)
          checkCancelled()
          if (!args.every((arg) => typeof arg === 'string')) return statement().get(...args)
          const key = `${sql}\u0000${JSON.stringify(args)}`
          if (rowsRead.has(key)) {
            const kept = rowsRead.get(key)
            return kept === undefined ? undefined : { ...kept }
          }
          const row: unknown = statement().get(...args)
          if (row === undefined || scalarRow(row)) {
            rowsRead.set(key, row)
            return row === undefined ? undefined : { ...row }
          }
          return row
        },
        *iterate(...args: unknown[]) {
          noteRead(args)
          for (const row of statement().iterate(...args)) {
            checkCancelled()
            yield row
          }
        },
      })
    })
    this.db.exec('BEGIN')
    try {
      this.db.prepare("SELECT rootpage FROM sqlite_schema WHERE name = 'events'").get()
      // Seeded only from checkpoint rows matching this snapshot's fold heads.
      if (cold && query.kind !== 'checkpoint' && this.madeBy !== undefined)
        seedFromCheckpoint(this.db, this.madeBy, foldHeads(this.db), this.answers)
      const read = <T>(answer: () => T): IncidentFact<T> => {
        try {
          return { value: answer() }
        } catch {
          checkCancelled()
          return null
        }
      }
      const store = createSessionStore(
        cancellable,
        Date.now,
        undefined,
        Math.random,
        checkCancelled,
        true,
        keepsFolds ? this.answers : undefined,
      )
      const wholeTables = this.wholeTables
      const requestedRouting = 'reuse' in query ? query.reuse?.routing : undefined
      const previousRouting = this.routing.find(
        ({ snapshot }) => snapshot === requestedRouting?.snapshot,
      )
      let nextRouting: RoutingSnapshot | undefined
      const judged = keepsFolds && judgesReadings(query.kind)
      /** A judged read takes each projection made earlier in it or kept, or makes and keeps it. */
      const projections = (
        facet: 'pieces' | 'listed',
        made: ReadonlyMap<string, WindowPieces> = new Map(),
      ) =>
        judged
          ? {
              get: (id: string): WindowPieces => {
                const done = made.get(id) ?? this.readings.get(id)?.[facet]?.value
                if (done !== undefined) return done
                const { value, deps } = this.bound(() =>
                  projectWindowPieces(
                    store,
                    id,
                    counted((unread) => store.piecesOwnedBy(id, unread)),
                    facet === 'listed',
                  ),
                )
                // As the ledger fold keeps only answers it read whole, a projection with a row or
                // ledger it could not read is answered but not kept, so the next read tries again.
                if (deps === undefined || value.skipped.length !== 0) return value
                const kept = { value, deps: new Set([id, ...deps]) }
                const owned = this.readings.get(id) ?? {}
                if (facet === 'pieces') owned.pieces = kept
                else owned.listed = kept
                this.readings.set(id, owned)
                return value
              },
            }
          : made
      function readRoutes(listingOnly: true): WindowListingStates
      function readRoutes(
        listingOnly?: false,
        projected?: ReadonlyMap<string, WindowPieces>,
      ): WindowRoutes
      function readRoutes(
        listingOnly = false,
        projected?: ReadonlyMap<string, WindowPieces>,
      ): WindowRoutes | WindowListingStates {
        const candidates = keptRouted(cancellable, store, wholeTables).askers
        const base = previousRouting
        const touched = new Set(base === undefined ? [] : requestedRouting?.touched)
        const routes: RoutingReading[] = []
        const { skipped, unread } = skippedRowCollector()
        for (const id of candidates) {
          checkCancelled()
          const kept = touched.has(id) ? undefined : base?.routes.get(id)
          if (kept !== undefined) {
            for (const ordinal of kept.skipped) unread.in(id)(ordinal)
            routes.push(kept)
          } else {
            routes.push({
              sessionId: id,
              requests: store.routedRequestsOf(id, unread),
              skipped: [...(skipped.get(id) ?? [])],
            })
          }
        }
        if (listingOnly)
          return {
            kind: 'listing',
            startedHereCounts: store.startedHereCounts(),
            routes,
            work: readWindowWork(cancellable, store, true, projections('listed'), wholeTables),
          }
        const questions = store.questionsAPersonMustAnswer(unread)
        const decisions = store.decisionsAwaitingAPerson(unread)
        const previousRaised =
          base === undefined
            ? undefined
            : new Map([...base.raised].filter(([id]) => !touched.has(id)))
        const work = readWindowWork(
          cancellable,
          store,
          false,
          projections('pieces', projected),
          wholeTables,
          previousRaised,
        )
        const snapshot = randomUUID()
        nextRouting = {
          snapshot,
          routes: new Map(routes.map((row) => [row.sessionId, row])),
          raised: new Map(work.raised.map((row) => [row[0], row])),
        }
        return {
          kind: 'routes',
          snapshot,
          routes,
          work,
          questions,
          decisions,
        }
      }
      let result: WindowReadResult
      if (query.kind === 'target-history') {
        result = {
          kind: 'target-history',
          generation: store.theActiveGeneration(query.sessionId),
          position: findTargetPosition(cancellable, query.sessionId, query.target),
        }
      } else if (query.kind === 'checkpoint') {
        // Only folds kept under a reuse token are current in this snapshot; a cold read has none.
        result = {
          kind: 'checkpoint',
          rows:
            cold || this.madeBy === undefined
              ? []
              : checkpointRowsOf(this.db, this.madeBy, this.answers, foldHeads(this.db)),
        }
      } else if (query.kind === 'listing') {
        result = readRoutes(true)
      } else if (query.kind === 'forest') {
        result = { kind: 'forest', ...readTheForestFirst(store, query.asked) }
      } else if (query.kind === 'forest-nodes') {
        result = {
          kind: 'forest-nodes',
          ...store.forestNodesOf(query.conversations, new Set(query.drawn), query.hidden),
        }
      } else if (query.kind === 'reconciliation-owners') {
        result = { kind: 'reconciliation-owners', owners: store.reconciliationOwners(true) }
      } else if (query.kind === 'reconciliation-folds') {
        const bound: BoundRead = (read) => this.bound(read)
        const reads = recordReconciliationReads(store, checkCancelled, bound)
        const cuts = new Map(query.cuts)
        result = {
          kind: 'reconciliation-folds',
          owners: query.holders.map((sessionId) => {
            checkCancelled()
            const piecesSkipped = new Set<SkippedRow>()
            const noted = noteOwnerSkips(sessionId, piecesSkipped)
            const { value: folded, deps } = bound(() => {
              const pieces = store.openPiecesOf(sessionId, noted)
              return {
                pieces,
                work: reconciliationWorkFromOpenPieces(store, sessionId, pieces, noted),
              }
            })
            const { pieces, work } = folded
            reads.forHolder(sessionId, pieces, work, cuts.get(sessionId))
            return {
              sessionId,
              pieces: pieces.map(withoutBrief),
              work: work.map(withoutBrief),
              piecesSkipped: [...piecesSkipped],
              ...(deps === undefined ? {} : { deps }),
            }
          }),
          reads: reads.all,
        }
      } else if (query.kind === 'incidents') {
        const owners = store.reconciliationOwners()
        const readings: IncidentReading[] = []
        const projected = new Map<string, WindowPieces>()
        const reported = new Map<string, IncidentFact<readonly string[]>>()
        const readWhatWasReportedTo = (pieces: readonly { readonly giver: string | null }[]) => {
          for (const { giver } of pieces)
            if (giver !== null && !reported.has(giver))
              reported.set(
                giver,
                read(() => [...store.workReportedTo(giver)]),
              )
        }
        for (const sessionId of owners) {
          checkCancelled()
          const kept = this.readings.get(sessionId)?.incident?.value
          if (kept !== undefined) {
            readings.push(kept.reading)
            projected.set(sessionId, kept.projected)
            readWhatWasReportedTo(kept.reading.pieces)
            continue
          }
          const asked = new Set<string>([sessionId])
          this.asking = asked
          let unread = false
          const fact = <T>(answer: () => T): IncidentFact<T> => {
            const value = read(answer)
            if (value === null) unread = true
            return value
          }
          const piecesSkipped = new Set<SkippedRow>()
          const routesSkipped = new Set<SkippedRow>()
          const messagesSkipped = new Set<SkippedRow>()
          const stopSkipped = new Set<SkippedRow>()
          const noted = (skipped: Set<SkippedRow>) => noteOwnerSkips(sessionId, skipped)
          const statesSkipped = new Set<SkippedRow>()
          const reconciled = store.reconciliationPieces(sessionId, noted(statesSkipped))
          checkCancelled()
          const states = reconciled.pieces
          const pieceProjection = projectWindowPieces(store, sessionId, {
            value: states,
            skipped: statesSkipped.size === 0 ? [] : [[sessionId, [...statesSkipped]]],
          })
          projected.set(sessionId, pieceProjection)
          for (const ordinal of statesSkipped) piecesSkipped.add(ordinal)
          const pieces = states.filter((one) => TASK_IS_OPEN[one.state])
          const work = reconciliationWorkFromOpenPieces(
            store,
            sessionId,
            pieces,
            noted(piecesSkipped),
          )
          const newestTurn = reconciled.newestTurn
          const stop = store.lastAskToStop(sessionId, noted(stopSkipped))
          const reading: IncidentReading = {
            sessionId,
            history: {
              roots: work
                .filter((one) => one.parent === null)
                .map((one) => [
                  one.piece,
                  fact(() => store.rootLines(one.piece)),
                  fact(() => store.turnBlockRootLines(one.piece)),
                ]),
              receipts: work.map((one) => [
                one.piece,
                fact(() => store.reconciliationReceipts(sessionId, one.piece)),
              ]),
              recovery: fact(() => store.reconciliationRecovery(sessionId)),
              newestTurn,
              driven: reconciled.driven === null ? null : { value: reconciled.driven },
              lastPerson:
                stop?.by === 'a-person'
                  ? fact(() => store.whenAPersonLastWrote(sessionId))
                  : { value: null },
              legacy: pieces
                .filter((one) => one.state === 'stalled' && one.giver !== null)
                .map((one) => [
                  one.piece,
                  one.giver!,
                  fact(() =>
                    store.legacyOrdinaryStallWasReported(sessionId, one.piece, one.giver!),
                  ),
                ]),
              states: states.map((one) => [one.piece, one.state]),
              statesSkipped: [...statesSkipped],
            },
            pieces: pieces.map(withoutBrief),
            work: work.map(withoutBrief),
            routes: store.routedRequestsOf(sessionId, noted(routesSkipped)),
            messages: store.messagesWaitingIn(sessionId, noted(messagesSkipped)),
            stop,
            piecesSkipped: [...piecesSkipped],
            routesSkipped: [...routesSkipped],
            messagesSkipped: [...messagesSkipped],
            stopSkipped: [...stopSkipped],
          }
          this.asking = undefined
          readWhatWasReportedTo(pieces)
          readings.push(reading)
          // A fact that could not be read this time, or a read bound to no id, is read again next time.
          if (unread || asked.has(UNBOUND)) continue
          this.readings.set(sessionId, {
            ...this.readings.get(sessionId),
            incident: { value: { reading, projected: pieceProjection }, deps: asked },
          })
        }
        const listed = new Set(owners)
        for (const [owner, kept] of this.readings)
          if (!listed.has(owner) && kept.incident !== undefined) {
            delete kept.incident
            if (FACETS.every((facet) => kept[facet] === undefined)) this.readings.delete(owner)
          }
        const askerReads = recordReconciliationReads(store, checkCancelled)
        for (const question of store.questionsAPersonMustAnswer().rows)
          askerReads.forAsker(
            question.askedBy,
            store.questionsRaisedIn(question.askedBy).get(question.requestId)?.piece ?? null,
          )
        result = {
          kind: 'incidents',
          owners: readings,
          reported: [...reported],
          routing: readRoutes(false, projected),
          reads: askerReads.all,
        }
      } else if (query.kind === 'link-state') {
        const routedTo = store.whoRoutedToWhom(query.represented)
        const askers = [...new Set(routedTo.map((one) => one.asker))]
        const ledgers = [...new Set([query.sessionId, ...query.represented, ...askers])].map(
          (id) =>
            [
              id,
              counted((unread) => ({
                routings: store.routedRequestsOf(id, unread),
                raised: [...store.questionsRaisedIn(id, unread)].map(
                  ([key, { piece, raisedBy, passedUpFrom }]) =>
                    [key, { piece, raisedBy, passedUpFrom }] as const,
                ),
              })),
            ] as const,
        )
        const given = counted((unread) =>
          openGivenWork(query.represented, (id) => store.piecesGivenBy(id, unread)).map(stateWork),
        )
        const named = query.nameNeeded
          ? (read(() => counted((unread) => store.workThatNames(query.sessionId, unread)))?.value ??
            null)
          : null
        const asks = store.instructionAsksWaitingIn(query.sessionId, rowsUnreadOnce())
        const asking = asks === null ? null : [...new Set(asks.map((one) => one.conversation))]
        result = { kind: 'link-state', asking, ledgers, given, routedTo, named }
      } else if (query.kind === 'work-given') {
        // Each small read says what its statements were bound to, so the host can tell whether a
        // write since its sample touched it (card 1378).
        const { value: work, deps } = this.bound(() => store.workGivenOutBy(query.sessionId))
        result = { kind: 'work-given', work, ...(deps === undefined ? {} : { deps }) }
      } else if (query.kind === 'work-given-edges') {
        const { value: work, deps } = this.bound(() => store.workThisOneGaveOut(query.sessionId))
        result = { kind: 'work-given-edges', work, ...(deps === undefined ? {} : { deps }) }
      } else if (query.kind === 'work-under') {
        const { value: level, deps } = this.bound(() =>
          readWorkUnder(store, query, rowsUnreadOnce()),
        )
        // A piece given to a conversation new to the level touches only the asked piece's holder of
        // all the ids this read can name.
        const holder = query.level === 'under' ? store.workById(query.of)?.owner : query.of
        result = {
          kind: 'work-under',
          level,
          ...(deps === undefined || holder === undefined
            ? {}
            : { deps: [...new Set([...deps, holder])] }),
        }
      } else if (query.kind === 'pieces-given') {
        // Each giver's pieces fold every owner it gave to: here, not on the main thread. Open
        // work only, without briefs, as the start notice reads it.
        result = {
          kind: 'pieces-given',
          pieces: counted((unread) => {
            const openOf = (givers: readonly string[]) =>
              givers.flatMap((giver) =>
                store.piecesGivenBy(giver, unread, 'open').map(withoutBrief),
              )
            const open = openOf(query.givers)
            if (query.andTheirHolders !== true) return open
            const holders = new Set(open.map((piece) => piece.owner))
            for (const giver of query.givers) holders.delete(giver)
            return [...open, ...openOf([...holders])]
          }),
        }
      } else if (query.kind === 'board-given') {
        // Each giver's fold reads every ledger it gave to: here, and only what the board can show
        // is sent back, the rest counted by the listing's own rule.
        const kept = new Set(query.kept)
        result = {
          kind: 'board-given',
          given: counted((unread) => {
            const all = query.givers.flatMap((giver) => store.piecesGivenBy(giver, unread))
            const open = (row: PieceRow) => TASK_IS_OPEN[row.state]
            const isKept = (row: PieceRow) =>
              row.answerReachedNobody === true || kept.has(row.piece)
            const { ended, rest } = listedOf(all, query, {
              open,
              kept: isKept,
              endedAt: (row) => row.endedAt,
            })
            const listed = new Set(ended)
            return {
              rows: all.filter((row) => open(row) || isKept(row) || listed.has(row)),
              rest: countedBy(
                rest.filter((row) => !open(row)),
                howAPieceEnded,
              ),
            }
          }),
        }
      } else if (query.kind === 'schedule-evidence') {
        result = { kind: 'schedule-evidence', ...store.scheduleEvidenceRows(query.sessionId) }
      } else if (query.kind === 'open-requests') {
        const unread = rowsUnreadOnce()
        const asked = store.questionsAPersonMustAnswer(unread, query.requests)
        result = {
          kind: 'open-requests',
          open: asked.rows.map((row) => row.requestId),
          rowsUnread: unread.count,
          ledgersSkipped: unread.ledgersSkipped,
        }
      } else if (query.kind === 'activity') {
        const reading = recentActivity(store, query.from, query.to)
        result = { kind: 'activity', ...reading }
      } else if (query.kind === 'files') {
        // Files returns no deps (card 1378): its statement is bound to the holder only and reaches
        // the rest of the tree by a recursive query, so a write under the tree would name no dep.
        if (store.conversationBinding(query.sessionId) === null) throw new WindowReadUnavailable()
        const files = store.filesKeptTogether({
          scope: 'tree',
          holder: query.sessionId,
          givers: query.givers,
        })
        const roster = store.agentIdentities()
        result = { kind: 'files', ...files, roster }
      } else {
        if (query.kind === 'routes') result = readRoutes()
        else {
          let states: WindowRoutes | null = null
          try {
            states = readRoutes()
          } catch (error) {
            console.warn('window worker could not read changed states', error)
            this.dropFolds()
          }
          const files: ReturnType<typeof store.filesKept>[number][] = []
          const failedFiles: string[] = []
          let roster: ReturnType<typeof store.agentIdentities> | null = null
          try {
            roster = store.agentIdentities()
          } catch (error) {
            console.warn('window worker could not read the file roster', error)
          }
          for (const { piece, resources } of query.kept) {
            try {
              if (roster === null) throw new WindowReadUnavailable()
              files.push(
                ...store
                  .filesKept({ scope: 'piece', piece })
                  .filter((row) => resources.includes(row.resource.resource)),
              )
            } catch (error) {
              failedFiles.push(piece)
              console.warn('window worker could not read kept files', error)
            }
          }
          result = { kind: 'publication', states, files, failedFiles, roster }
        }
      }
      if (refused !== undefined) throw refused
      checkCancelled()
      this.db.exec('COMMIT')
      if (nextRouting !== undefined) {
        this.routing.push(nextRouting)
        if (this.routing.length > ROUTING_SNAPSHOTS_KEPT) this.routing.shift()
      }
      if (result.kind === 'routes' || result.kind === 'listing') {
        this.cacheToken ??= this.aNewToken()
        result = { ...result, cacheToken: this.cacheToken }
      } else if (result.kind === 'incidents') {
        this.cacheToken ??= this.aNewToken()
        result = { ...result, routing: { ...result.routing, cacheToken: this.cacheToken } }
      } else if (result.kind === 'publication' && result.states !== null) {
        this.cacheToken ??= this.aNewToken()
        result = { ...result, states: { ...result.states, cacheToken: this.cacheToken } }
      }
      return result
    } catch (error) {
      if (this.db.inTransaction) this.db.exec('ROLLBACK')
      if (keepsFolds) this.dropFolds()
      throw error
    }
  }

  close(): void {
    this.dropFolds()
    this.db.close()
  }

  /** What the last read folded whole, for its slow-read timing line; undefined when nothing. */
  wholeFoldsMade(): WholeFoldsMade | undefined {
    return this.wholeFolds.made()
  }

  /**
   * Drops every kept fold and every token given, so the next read is cold and seeds from the
   * checkpoint rather than reading every fold again under a token it still knows.
   */
  private dropFolds(): void {
    this.answers.clear()
    this.forgetWholeTables()
    this.readings.clear()
    this.cacheToken = undefined
    this.tokensGiven.clear()
  }

  /** Runs `read` noting the ids its statements are bound to; an enclosing reading notes them too. */
  private bound<T>(read: () => T): { readonly value: T; readonly deps?: readonly string[] } {
    const outer = this.asking
    const asked = new Set<string>()
    this.asking = asked
    try {
      const value = read()
      // A read that ran no statement cannot say what it read: it is read again, as an unbound one.
      return asked.size === 0 || asked.has(UNBOUND) ? { value } : { value, deps: [...asked] }
    } finally {
      this.asking = outer
      if (outer !== undefined) for (const id of asked) outer.add(id)
    }
  }

  /** Notes the ids a statement is bound to, while a reading is being made. */
  private noteRead(args: readonly unknown[]): void {
    const asking = this.asking
    if (asking === undefined) return
    let bound = false
    const note = (value: unknown): void => {
      if (Array.isArray(value)) return value.forEach(note)
      if (typeof value !== 'string') return
      // A list of ids inside one string binds ids no write is matched against: read it each time.
      if (/^\s*[[{]/.test(value)) asking.add(UNBOUND)
      asking.add(value)
      bound = true
    }
    for (const arg of args)
      if (arg !== null && typeof arg === 'object' && !Array.isArray(arg))
        Object.values(arg).forEach(note)
      else note(arg)
    if (!bound) asking.add(UNBOUND)
  }

  private forgetWholeTables(): void {
    this.routing.length = 0
    delete this.wholeTables.work
    delete this.wholeTables.routed
    delete this.wholeTables.orphans
  }

  private aNewToken(): string {
    const token = randomUUID()
    this.tokensGiven.add(token)
    if (this.tokensGiven.size > TOKENS_KEPT) {
      const oldest = this.tokensGiven.values().next().value
      if (oldest !== undefined) this.tokensGiven.delete(oldest)
    }
    return token
  }
}
