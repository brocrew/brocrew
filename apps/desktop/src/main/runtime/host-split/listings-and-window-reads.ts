import type { DesktopAttentionTarget } from '../../../shared/desktop-attention'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { WorkspaceReads } from './workspace-reads'
import type { RuntimeHostDeps } from '../host-dependencies'
import { filesLibraryForWindow, teamProfileGraphForWindow } from '../window-reads'
import { KeptFiles } from '../kept-files'
import type { ConversationIdentity } from '../../../shared/conversation-title'
import { type RuntimeEventSink } from '../conversation-caller'
import type { FilesLibraryRequest, FilesLibraryResult } from '../../../shared/files-library'
import type {
  TeamProfileGraphRequest,
  TeamProfileGraphResult,
} from '../../../shared/team-profile-graph'
import type {
  PastWorkSearchResult,
  PastWorkTranscriptScope,
} from '../../../shared/past-work-search'
import {
  circleKeyOf,
  currentIncident,
  whoWasTold,
  type CircleStands,
  type ReconciliationPiece,
} from '../work-reconciliation'
import type { ReconciliationReceipt } from '../../../shared/reconciliation-contracts'
import { type ArchivedConversations } from '../../archived-file'
import type { AgentIdentity } from '../../../shared/runtime-ipc'
import { type DocumentContent, type DocumentForm } from '../../../shared/documents'
import { type ResourceRefusal } from '../../resources/resources'
import { workRunningElsewhere } from '../live-hosts'
import {
  type ResumableSessionInfo,
  type RunningState,
  type UnresumableSessionInfo,
} from '../../../shared/runtime-ipc'
import { ledgersSkippedOf } from '../../db/session-store'
import type { ResourceRow } from '../../db/session-store'
import type { LedgerWalk } from '../../../shared/question-contracts'
import { WorkSearch } from '../work-search'
import type { SpawnEdge } from '../../../shared/who-called-whom'
import { type ForestNodesPage } from '../../../shared/the-whole-forest'
import {
  aPersonCanActOn,
  ownWorkOnceForEachSignInCut,
  type WorkIncident,
} from '../../../shared/work-incidents'
import { RECOVERY_KINDS } from '../../../shared/work-waits'
import type { PublicationEpoch } from '../../../shared/data-version'
import {
  RECENT_CONVERSATION_PAGE_SIZE,
  type ListingAnswer,
  type ListingRefused,
  type PublishedListing,
  type RecentConversation,
} from '../../../shared/listing-published'
import type {
  CountedRows,
  PersonsQueue,
  PersonsQueueAnswer,
  PersonsQueueRefused,
} from '../../../shared/persons-published'
import type { InstructionAskWaiting } from '../../../shared/own-instructions'
import type { McpServerRequestForAPerson } from '../../../shared/conversation-events'
import type { McpServerRequestWaiting } from '../../../shared/mcp-server-requests'
import { REQUEST_IS_OPEN } from '../../../shared/questions'
import { type RowsUnread, rowsUnreadOnce } from '../../../shared/rows-unread'
import { aStallItsGiverCanBeToldOf, type StalledWork } from '../../../shared/stalled-work'
import type { StoppedWorkForAPerson } from '../../../shared/stopped-work'
import { distilSkipping } from '../digest'
import { MAX_DIGEST_SPAN_MS, WINDOW_WAS_CHOSEN, type DigestReading } from '../../../shared/digest'
import type { QueuedMessage } from '../queued-message'
import { type KeptCuts } from '../../turns-the-app-cut-file'
import { type ListingReadFloor } from './answer-reads'
import { type WakeUp } from './wakes-and-restarts'
import { onItsWayOut, type SessionSlot } from './session-slot'
import { Reconciliation } from './reconciliation'
import type { LaunchRegistry } from '../launch-registry'
import type { WindowReadCache, WindowRoutingReads, WindowWriterStamp } from '../../database/index'
import type { WorkspaceAnswers } from './workspace-answers'
import type { AgentKnowledge } from './agent-knowledge'
import { aPersonsStopStands } from './reconciliation-notices'
import type { PersonsQuestions } from '../persons-questions'
import { pendingCardsIn } from './pending-cards'
import { personsCoverage } from '../persons-coverage'
import {
  WaitingCount,
  theWorkListsPieces,
  waitingTotal,
  type CountedWaiting,
} from '../waiting-count'

/** An incidents reading, with what it is exact at. */
interface StampedIncidents {
  readonly walk: LedgerWalk<WorkIncident>
  readonly seq: number
  /** The earliest time a wait on a time it read ends; it is exact only before. */
  readonly validUntil: number
  readonly holders: ReadonlySet<string>
  readonly live: string
}

type ListingsAndWindowReadsDeps = Pick<
  RuntimeHostDeps,
  | 'filesLibraries'
  | 'filesLibraryRevision'
  | 'store'
  | 'teamProfileGraphRevision'
  | 'teamProfileGraphs'
  | 'desktopRequestsRead'
  | 'waitingCountMoved'
  | 'windowReader'
>

/** What ListingsAndWindowReads reaches in RuntimeHost, each read only when called. */
interface ListingsAndWindowReadsHost {
  aCircleStands(piece: string, waitKey: string, current: ReconciliationPiece): CircleStands
  askTheFlush(): void
  beginTheDeferredStartup(): void
  decisionsForAPerson: PersonsQuestions['decisionsForAPerson']
  forAPerson: WorkspaceAnswers['forAPerson']
  identityUseNow: AgentKnowledge['identityUseNow']
  incidentsForWindow<T>(compose: () => T): Promise<T>
  initialReconciliation(): Promise<void> | undefined
  itsHolderIsStopped(holder: string, answer?: RowsUnread): boolean
  moveThePersons(): void
  nameByItsWorkUnder(conversation: string, piece: string | null): string
  now(): number
  oneCallingPerAnswer(): (conversation: string) => string
  oneNamingPerAnswer(identities?: () => readonly AgentIdentity[]): (id: string) => string
  questionsForAPerson: PersonsQuestions['questionsForAPerson']
  readConversationIdentity(conversation: string): ConversationIdentity | null
  readForWindow<T>(
    answer: (floor?: ListingReadFloor & { refresh: boolean }) => T,
    kind?: 'routes' | 'listing',
  ): Promise<T>
  reconciliationReading(
    onlyPiece?: string,
    holders?: ReadonlySet<string>,
    boundary?: { next: number },
  ): ReturnType<Reconciliation['reconciliationReading']>
  reconciliationReceiptsFor(
    pieces: readonly ReconciliationPiece[],
  ): ReadonlyMap<string, readonly ReconciliationReceipt[]>
  resumesTheInterruptedPiece(owner: string, piece: string, stalledAt: number | null): boolean
  runningStateOf(sessionId: string): RunningState
  shown<Row>(walk: LedgerWalk<Row>, conversationOf: (row: Row) => string): LedgerWalk<Row>
  theIdsItStandsFor(sessionId: string): readonly string[]
  theOneInItsPlace(sessionId: string): string
  theListing(): {
    readonly at: number
    readonly resumable: ResumableSessionInfo[]
    readonly unresumable: UnresumableSessionInfo[]
    readonly complete: boolean
  }
  whatToCallTheConversation(conversation: string): string
  windowReads(): Pick<WindowReadCache, 'withSlot' | 'sample' | 'overtaken' | 'overtakenFrom'>
  windowRoutingReads(): Pick<WindowRoutingReads, 'queue'>
  workRunningElsewhere(): ReturnType<typeof workRunningElsewhere>
  aReopenIsBeingDecidedFor(): Map<string, number>
  goesOnAfterResume(conversation: string): boolean
  archived(): ArchivedConversations
  arrivals(): Map<string, Promise<void>>
  cutsAreReadable(): boolean
  cutsKept(): KeptCuts
  heldAtAStop(): Map<string, QueuedMessage[]>
  keptFiles(): KeptFiles
  launches(): LaunchRegistry
  publicationEpoch(): PublicationEpoch
  publicationSeq(): number
  reopeningForWhatWaited(): Set<string>
  slots(): Map<string, SessionSlot>
  startsInFlight(): Map<string, Promise<string>>
  statesToAsk(): Set<string>
  wakeUps(): Map<string, WakeUp>
  workSearch(): WorkSearch
  workspaceReads(): WorkspaceReads
}

/** Between the starts of two counts of what waits on the person, unless one is asked at once. */
const COUNTS_APART_MS = 2_500

/** Window reads, including the conversation listing, the person's queue and the Dock count. */
export class ListingsAndWindowReads {
  /** Passing this time invalidates the queue stamp for the next incident read. */
  private nextTimeBoundary = Number.POSITIVE_INFINITY
  private unreadWaitingRows = 0
  private readonly waitingCount = new WaitingCount(
    () => this.waitingOnAPersonForTheDock(this.host.initialReconciliation()),
    ({ count, unread, byConversation, asked }) =>
      this.deps.waitingCountMoved?.(count, unread, byConversation, asked),
    () => (this.deps.windowReader === undefined ? 0 : COUNTS_APART_MS),
    (requests) => this.deps.desktopRequestsRead?.(requests),
  )

  constructor(
    private readonly readDeps: () => ListingsAndWindowReadsDeps,
    private readonly host: ListingsAndWindowReadsHost,
  ) {}

  private get deps(): ListingsAndWindowReadsDeps {
    return this.readDeps()
  }

  get waitingRowsUnread(): number {
    return this.unreadWaitingRows
  }

  waitingCountMayHaveMoved(atOnce = false): void {
    this.waitingCount.mayHaveMoved(atOnce)
  }

  closeWaitingCount(): void {
    this.waitingCount.close()
  }

  waitingOnAPerson(): number {
    return this.readWaitingCount().count
  }

  private readWaitingCount(): CountedWaiting {
    const reading = this.host.forAPerson(
      'waitingOnAPerson',
      () => {
        // The window's own reading of the same moment: one composition serves both.
        const {
          reading: { needsYou: queue, waitingByConversation },
          requests,
        } = this.host.workspaceReads().readWorkspaceWithAttention()
        const incidents = this.readWorkIncidentsForAPerson()
        const stalled = this.stalledWorkForAPerson()
        const stopped = this.stoppedWorkForAPerson()
        const work = theWorkListsPieces<StalledWork | StoppedWorkForAPerson>(
          incidents,
          stalled,
          stopped,
        )
        const unroutedCards = this.cardsNothingRouted()
        const unrouted = [...unroutedCards.keys()]
        const byConversation = new Map(Object.entries(waitingByConversation))
        for (const id of [
          ...incidents.rows.map((row) => row.holder),
          ...work.undriven.map((row) => ('holder' in row ? row.holder : row.owner)),
          ...unrouted,
        ]) {
          byConversation.set(id, (byConversation.get(id) ?? 0) + 1)
        }
        const queued = queue.counted === 'not-at-all' ? 0 : queue.count
        const count = waitingTotal({
          queue: queued,
          incidents: incidents.rows.length,
          undriven: work.undriven.length,
          providers: this.host
            .identityUseNow(this.deps.store.agentIdentities())
            .filter((use) => use.runsOn.from === 'its-conversations-differ').length,
          unrouted: unrouted.length,
        })
        // A walk that skipped a whole record is short with no row to count: it counts as one.
        const unread =
          (queue.counted === 'short' ? Math.max(1, queue.unread) : 0) +
          this.instructionAsksCounted().rowsUnread +
          this.mcpServerRequestsCounted().rowsUnread +
          work.unread
        return {
          count,
          unread,
          byConversation: Object.fromEntries(byConversation),
          asked: queued + unrouted.length,
          requests:
            queue.counted === 'in-full'
              ? [...requests, ...[...unroutedCards.values()].flat()]
              : undefined,
        }
      },
      // A short answer is composed again at the next ask.
      (answer) => answer.unread === 0,
    )
    this.unreadWaitingRows = reading.unread
    return reading
  }

  /** A conversation parked on a card its provider holds, with no open routed request behind it. */
  private cardsNothingRouted(): Map<string, DesktopAttentionTarget[]> {
    const parked = new Map<string, DesktopAttentionTarget[]>()
    for (const [id, slot] of this.host.slots()) {
      const session = slot.session
      if (onItsWayOut(slot) || session?.handle.status() !== 'waiting_permission') continue
      const routed = this.deps.store.routedRequestsOf(id)
      if (routed.some((one) => REQUEST_IS_OPEN[one.state])) continue
      const cards: DesktopAttentionTarget[] = []
      for (const [requestId, { asked }] of session.openCards) {
        if (routed.some((one) => one.requestId === requestId)) continue
        cards.push({
          kind: asked.type === 'permission_request' ? 'approval' : 'question',
          conversation: id,
          id: requestId,
        })
      }
      parked.set(id, cards)
    }
    return parked
  }

  tellTheWaitingCount(): number | null {
    return this.waitingCount.tell()
  }

  /** The same asks, with the rows the read could not take; a short read is read again. */
  instructionAsksCounted(): CountedRows<InstructionAskWaiting> {
    return this.host.forAPerson('instructionAsksWaiting', () => {
      const unread = rowsUnreadOnce()
      const rows =
        this.host.windowRoutingReads().queue('instructions', unread) ??
        this.deps.store.instructionAsksWaiting(unread)
      return { rows, rowsUnread: unread.count }
    })
  }

  /** The same requests, with the rows the read could not take; a short read is read again. */
  mcpServerRequestsCounted(): CountedRows<McpServerRequestWaiting> {
    return this.host.forAPerson('mcpServerRequestsWaiting', () => {
      const unread = rowsUnreadOnce()
      const rows =
        this.host.windowRoutingReads().queue('servers', unread) ??
        this.deps.store.mcpServerRequestsWaiting(unread)
      return { rows, rowsUnread: unread.count }
    })
  }

  stalledWorkForAPerson(): LedgerWalk<StalledWork> {
    return this.host.forAPerson('stalledWorkForAPerson', () => this.stalledWorkForAPersonComposed())
  }

  stalledWorkForAPersonComposed(): LedgerWalk<StalledWork> {
    const whatToCall = this.host.oneCallingPerAnswer()
    const byItsWork = new Map<string, string>()
    const nameByItsWork = (conversation: string, piece: string): string => {
      const key = `${conversation}\u0000${piece}`
      const held = byItsWork.get(key)
      if (held !== undefined) return held
      const word = this.host.nameByItsWorkUnder(conversation, piece)
      byItsWork.set(key, word)
      return word
    }
    const unread = rowsUnreadOnce()
    const walked = this.host.shown(
      this.host.windowRoutingReads().queue('stalls', unread) ??
        this.deps.store.stalledWorkNobodyWasToldAbout(unread),
      (row) => row.owner,
    )
    return {
      walk: walked.walk,
      ledgers: walked.ledgers,
      rowsUnread: walked.rowsUnread,
      rows: walked.rows.flatMap((piece) => {
        if (!aStallItsGiverCanBeToldOf(piece)) return []
        // Quiet turns become visible only when their reminder ladder reaches the person.
        if (piece.stalledBecause === 'turn_ended') return []
        // What a restart left is the agents' to settle: the giver is told when it next runs.
        if (piece.stalledBecause === 'app_restarted') return []
        if (
          piece.stalledBecause === 'turn_interrupted' &&
          piece.stalledBy === null &&
          this.host.resumesTheInterruptedPiece(piece.owner, piece.piece, piece.stalledAt)
        )
          return []
        return [
          {
            piece: piece.piece,
            label: piece.label,
            title: piece.title,
            owner: piece.owner,
            ownerName: whatToCall(piece.owner),
            giver: piece.giver,
            giverName: whatToCall(piece.giver),
            because: piece.stalledBecause,
            askedToStop:
              piece.stalledBy === null
                ? null
                : {
                    by: piece.stalledBy.by,
                    asker: piece.stalledBy.asker,
                    askerName:
                      piece.stalledBy.asker === null
                        ? null
                        : nameByItsWork(piece.stalledBy.asker, piece.piece),
                  },
            stalledAt: piece.stalledAt,
          },
        ]
      }),
      ...ledgersSkippedOf(unread.ledgersSkipped),
    }
  }

  stoppedWorkForAPerson(): LedgerWalk<StoppedWorkForAPerson> {
    return this.host.forAPerson('stoppedWorkForAPerson', () => this.stoppedWorkForAPersonComposed())
  }

  stoppedWorkForAPersonComposed(): LedgerWalk<StoppedWorkForAPerson> {
    const nameOf = this.host.oneCallingPerAnswer()
    const unread = rowsUnreadOnce()
    const found = this.host.shown(
      this.host.windowRoutingReads().queue('stops', unread) ??
        this.deps.store.stalledWorkItsGiverWasToldAbout(unread),
      (row) => row.owner,
    )
    const rows = found.rows.flatMap((row) => {
      if (!aStallItsGiverCanBeToldOf(row) || row.stalledAt === null) return []
      if (!aPersonsStopStands(this.deps.store, row.owner, unread)) return []
      if (!this.host.itsHolderIsStopped(row.owner, unread)) return []
      const { piece, label, title, owner, giver, stalledAt } = row
      const holderName = nameOf(owner)
      const giverName = nameOf(giver)
      return [{ piece, label, title, holder: owner, holderName, giver, giverName, at: stalledAt }]
    })
    return {
      walk: found.walk,
      ledgers: found.ledgers,
      rowsUnread: unread.count,
      rows,
      ...ledgersSkippedOf(unread.ledgersSkipped),
    }
  }

  /**
   * Every agent's request to register an MCP server that waits on a person, oldest first, each
   * with what its asking conversation is called, and the rows the read could not take (a short read
   * is read again). A read, on no toolset.
   */
  mcpServerRequestsForAPerson(): CountedRows<McpServerRequestForAPerson> {
    return this.host.forAPerson('mcpServerRequestsForAPerson', () => {
      const { rows, rowsUnread } = this.mcpServerRequestsCounted()
      return {
        rows: rows.map((one) => ({
          ...one,
          askerCalled: this.host.whatToCallTheConversation(
            this.host.theOneInItsPlace(one.conversation),
          ),
        })),
        rowsUnread,
      }
    })
  }

  waitingOnAPersonForTheDock(
    initial: Promise<void> | undefined,
  ): CountedWaiting | Promise<CountedWaiting> {
    if (this.deps.windowReader === undefined) return this.readWaitingCount()
    return (initial ?? Promise.resolve()).then(() =>
      this.host.incidentsForWindow(() => this.readWaitingCount()),
    )
  }

  /** All queue facts share one worker snapshot, then compose with live state at one publication. */
  async personsQueue(): Promise<PersonsQueueAnswer> {
    try {
      // Observe an already-resolved activation; never wait for the first list or provider starts.
      await Promise.resolve()
      const initial = this.host.initialReconciliation()
      if (this.deps.windowReader !== undefined && initial !== undefined)
        await this.host.windowReads().withSlot(() => initial)
      // Archiving writes, so a snapshot asked for at this revision or later holds every move
      // before it; the archive filter then matches it if nothing moved since.
      const archived = {
        from: this.host.windowReads().sample({ kind: 'routes' }),
        moves: this.host.archived().moves(),
      }
      if (this.deps.windowReader !== undefined) {
        try {
          return await this.host.incidentsForWindow(() =>
            this.personsQueueAssembled(this.stampedIncidents(), archived),
          )
        } catch (error) {
          if (this.host.launches().closed) throw error
          return await this.host.readForWindow(() => this.personsQueueAssembled(null, archived))
        }
      }
      let incidents: StampedIncidents | null = null
      try {
        incidents = await this.host.incidentsForWindow(() => this.stampedIncidents())
      } catch (error) {
        if (this.host.launches().closed) throw error
      }
      return await this.host.readForWindow(() => this.personsQueueAssembled(incidents, archived))
    } catch (error) {
      return this.personsQueueRefused(errorMessage(error))
    }
  }

  /** The incidents, with the sequence, the time and the live facts they are exact at. */
  private stampedIncidents(): StampedIncidents {
    this.deps.store.checkCommitted()
    this.aTimeBoundaryPassed()
    const seq = this.host.publicationSeq()
    const holders = new Set<string>()
    const boundary = { next: Number.POSITIVE_INFINITY }
    const walk = this.readWorkIncidentsForAPerson(holders, boundary)
    this.nextTimeBoundary = Math.min(this.nextTimeBoundary, boundary.next)
    return {
      walk,
      seq,
      // An overtaken walk is never kept as current; its own read publishes it as behind.
      validUntil: this.host.windowReads().overtaken ? Number.NEGATIVE_INFINITY : boundary.next,
      holders,
      live: this.incidentsLiveFacts(holders),
    }
  }

  /** Moves the queue once the clock has passed a wait on a time a reading depended on. */
  private aTimeBoundaryPassed(): void {
    if (this.host.now() < this.nextTimeBoundary) return
    this.nextTimeBoundary = Number.POSITIVE_INFINITY
    this.host.moveThePersons()
  }

  private personsQueueAssembled(
    incidents: StampedIncidents | null,
    archived: { readonly from: WindowWriterStamp | null; readonly moves: number },
  ): PersonsQueueAnswer {
    const part = <T>(read: () => T): T | null => {
      try {
        return read()
      } catch (error) {
        console.warn(
          `runtime host could not read part of the person's queue: ${errorMessage(error)}`,
        )
        return null
      }
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      this.deps.store.checkCommitted()
      this.aTimeBoundaryPassed()
      const seq = this.host.publicationSeq()
      const parts: Omit<PersonsQueue, 'published'> = {
        questions: part(() => this.host.questionsForAPerson()),
        decisions: part(() => this.host.decisionsForAPerson()),
        instructionAsks: part(() => this.instructionAsksCounted()),
        mcpServerRequests: part(() => this.mcpServerRequestsForAPerson()),
        stalled: part(() => this.stalledWorkForAPerson()),
        stopped: part(() => this.stoppedWorkForAPerson()),
        incidents:
          incidents !== null &&
          incidents.seq === seq &&
          (this.host.windowReads().overtaken || this.host.now() < incidents.validUntil) &&
          this.incidentsLiveFacts(incidents.holders) === incidents.live
            ? incidents.walk
            : null,
        pendingCards: part(() => pendingCardsIn(this.host.slots(), this.deps.store)),
      }
      // Another connection's commit heard in the middle: compose once more at the new stamp.
      if (this.host.publicationSeq() !== seq) continue
      const reads = this.host.windowReads()
      return {
        ...parts,
        published: {
          epoch: this.host.publicationEpoch(),
          seq,
          covers: personsCoverage(
            parts,
            reads.overtaken,
            this.host.archived().moves() === archived.moves &&
              archived.from !== null &&
              reads.overtakenFrom?.writer === archived.from.writer &&
              reads.overtakenFrom.revision >= archived.from.revision,
          ),
        },
      }
    }
    return this.personsQueueRefused('The queue changed while it was read.')
  }

  /** Reads historical incident facts off main before composing with the current live state. */
  async workIncidentsForWindow(): Promise<LedgerWalk<WorkIncident>> {
    return this.host.incidentsForWindow(() => this.readWorkIncidentsForAPerson())
  }

  listRecentConversations(): readonly RecentConversation[] {
    const { store } = this.deps
    const catalogued = [
      ...store.resumable(),
      ...store.unresumable().filter((row) => !row.foundInUserHome && !row.restoredFromBundle),
    ]
      .filter((row) => !this.host.archived().has(row.sessionId))
      .sort((one, other) => other.updatedAt - one.updatedAt)
    const recent = catalogued.slice(0, RECENT_CONVERSATION_PAGE_SIZE)
    const started = store.startedByAPerson()
    const theirs = catalogued
      .slice(RECENT_CONVERSATION_PAGE_SIZE)
      .filter((row) => started.has(row.sessionId))
    return [...recent, ...theirs].map(({ sessionId, profileId, provider, cwd, updatedAt }) => ({
      sessionId,
      profileId,
      provider,
      cwd,
      updatedAt,
      running: this.host.runningStateOf(sessionId),
      identity: this.host.readConversationIdentity(sessionId),
    }))
  }

  async listConversations(): Promise<ListingAnswer> {
    let answer: PublishedListing
    try {
      answer = await this.host.readForWindow((floor): PublishedListing => {
        const { resumable, unresumable, complete } = this.host.theListing()
        if (
          [...resumable, ...unresumable].some((row) => this.host.statesToAsk().has(row.sessionId))
        )
          this.host.askTheFlush()
        const seq = floor?.seq ?? this.host.publicationSeq()
        return {
          resumable,
          unresumable,
          ...(floor === undefined ? {} : { readAsOf: floor.read, refresh: floor.refresh }),
          published: {
            epoch: floor?.epoch ?? this.host.publicationEpoch(),
            seq,
            covers: complete
              ? { population: 'listing', complete: true }
              : {
                  population: 'listing',
                  complete: false,
                  ids: [...resumable, ...unresumable].map((row) => row.sessionId),
                },
          },
        }
      }, 'listing')
    } catch (error) {
      return this.listingRefused(errorMessage(error))
    }
    this.host.beginTheDeferredStartup()
    return answer
  }

  /** The listing refused as a whole, at the stamp current now. Reads nothing. */
  listingRefused(because: string): ListingRefused {
    return {
      refused: because,
      published: { epoch: this.host.publicationEpoch(), seq: this.host.publicationSeq() },
    }
  }

  personsQueueRefused(because: string): PersonsQueueRefused {
    return {
      refused: because,
      published: { epoch: this.host.publicationEpoch(), seq: this.host.publicationSeq() },
    }
  }

  /** The live facts an incidents reading consults for these holders, as one comparable string. */
  incidentsLiveFacts(holders: ReadonlySet<string>): string {
    const elsewhere = this.host.workRunningElsewhere()
    return JSON.stringify(
      [...holders].sort().map((holder) => {
        const slot = this.host.slots().get(holder)
        const session = slot?.session ?? null
        return [
          holder,
          elsewhere.has(holder),
          this.host.aReopenIsBeingDecidedFor().has(holder),
          this.host.goesOnAfterResume(holder),
          this.host.reopeningForWhatWaited().has(holder),
          this.host.startsInFlight().has(holder),
          this.host.arrivals().has(holder),
          this.host.heldAtAStop().get(holder)?.length ?? 0,
          slot === undefined
            ? null
            : session === null
              ? 'starting'
              : [
                  session.reopeningOnTheCurrentSignIn === true,
                  session.handle.status(),
                  session.mailbox.length,
                  session.background.running.map((one) => one.id),
                  session.scheduled?.jobs.map((one) => one.id) ?? null,
                ],
          this.host
            .wakeUps()
            .get(holder)
            ?.level?.jobs.map((one) => one.id) ?? null,
          this.host.cutsAreReadable() ? (this.host.cutsKept().cuts[holder] ?? null) : 'unreadable',
          this.host.archived().has(holder),
        ]
      }),
    )
  }

  readWorkIncidentsForAPerson(
    holders?: Set<string>,
    boundary?: { next: number },
  ): LedgerWalk<WorkIncident> {
    const reading = this.host.reconciliationReading(undefined, undefined, boundary)
    for (const piece of reading.rows) holders?.add(piece.holder)
    const rows: WorkIncident[] = []
    const receiptsUnread = new Set<string>()
    const receipts = this.host.reconciliationReceiptsFor(
      reading.rows.filter((one) => one.disposition !== 'unknown'),
    )
    for (const piece of reading.rows) {
      if (piece.disposition === 'ended' || piece.disposition === 'unknown') continue
      try {
        const recovering = piece.recoveryIncident ?? null
        if (piece.disposition === 'working' && recovering === null) continue
        if (piece.disposition === 'waiting' && !piece.validWait) continue
        const own = receipts.get(piece.piece)
        if (own === undefined) {
          receiptsUnread.add(piece.holder)
          continue
        }
        const episode = currentIncident(own)
        const last = episode.at(-1)
        if (last?.step !== 'person') continue
        // A cut turn that waits no longer, listed until the next look at its work closes it.
        if (recovering === null && RECOVERY_KINDS.has(last.kind)) continue
        const circleKey = circleKeyOf(episode)
        if (
          circleKey === undefined
            ? piece.validWait
            : this.host.aCircleStands(piece.piece, circleKey, piece) !== 'standing'
        )
          continue
        if (piece.issue?.waitKey !== undefined && last.waitKey !== piece.issue.waitKey) continue
        const told = whoWasTold(episode, (to, id) => this.deps.store.reconciliationDelivery(to, id))
        const incident: WorkIncident = {
          piece: piece.piece,
          label: piece.label,
          title: piece.title,
          holder: piece.holder,
          holderName: this.host.whatToCallTheConversation(piece.holder),
          giver: piece.giver,
          giverName: piece.giver === null ? null : this.host.whatToCallTheConversation(piece.giver),
          kind:
            recovering?.kind ??
            (last.kind === 'stopped'
              ? 'stopped'
              : episode.some((one) => one.outcome === 'failed')
                ? 'notice-not-delivered'
                : last.kind),
          ...(recovering?.recovery === undefined ? {} : { recovery: recovering.recovery }),
          since: last.since,
          ...(last.cause === undefined ? {} : { cause: last.cause }),
          ...(last.other === undefined ? {} : { other: last.other }),
          ...(Object.keys(told).length === 0 ? {} : { told }),
        }
        // A stall an agent owns goes to its holder and giver; the person's own Stop stays his.
        if (piece.stoppedByPerson === true || aPersonCanActOn(incident)) rows.push(incident)
      } catch {
        receiptsUnread.add(piece.holder)
      }
    }
    return this.host.shown(
      {
        ...reading,
        rowsUnread: reading.rowsUnread + receiptsUnread.size,
        rows: ownWorkOnceForEachSignInCut(rows).sort(
          (a, b) => a.since - b.since || a.piece.localeCompare(b.piece),
        ),
      },
      (one) => one.holder,
    )
  }

  forestNodes(
    drawn: readonly string[],
    conversations: readonly string[],
  ): Promise<ForestNodesPage> {
    return this.host.workspaceReads().forestNodes(drawn, conversations)
  }

  spawnEdge(conversation: string): SpawnEdge {
    const binding = this.deps.store.conversationBinding(conversation)
    return {
      conversation,
      identity: binding?.identity ?? null,
      provider: binding?.provider ?? null,
      running: this.host.runningStateOf(conversation),
    }
  }

  digest(from: number, to: number): DigestReading {
    if (!(to > from) || to - from > MAX_DIGEST_SPAN_MS) {
      throw new Error(
        `a digest window must end after it starts and span at most ` +
          `${String(MAX_DIGEST_SPAN_MS)} ms: ${String(from)}..${String(to)}`,
      )
    }
    const identities = this.deps.store.agentIdentities()
    const name = this.host.oneNamingPerAnswer(() => identities)
    const started = performance.now()
    const { read, distilled } = distilSkipping(this.deps.store.digestWindow(from, to), name)
    return {
      window: { from, to },
      limit: { says: WINDOW_WAS_CHOSEN },
      digest: {
        sessions: new Set(read.rows.map((row) => row.sessionId)).size,
        read: {
          walk: read.walk,
          ledgers: read.ledgers,
          rowsUnread: read.rowsUnread,
          ...ledgersSkippedOf(read.ledgersSkipped),
        },
        lines: distilled.lines,
        gaps: distilled.gaps,
        fanOut: distilled.fanOut,
      },
      heldByNoAgent: this.deps.store.conversationsHeldByNoAgent(),
      cost: { totalMs: +(performance.now() - started).toFixed(2) },
    }
  }

  readResource(
    resourceId: string,
  ):
    | { ok: true; resource: ResourceRow; form: DocumentForm; content: DocumentContent }
    | { ok: false; refusal: ResourceRefusal } {
    return this.host.keptFiles().readResource(resourceId)
  }

  filesLibraryForWindow(
    request: FilesLibraryRequest,
    sink: RuntimeEventSink,
  ): Promise<FilesLibraryResult> {
    try {
      return filesLibraryForWindow(request, sink, {
        libraries: this.deps.filesLibraries,
        revision: () => this.deps.filesLibraryRevision?.(),
        closed: () => this.host.launches().closed,
        givers: (conversation) => this.host.theIdsItStandsFor(conversation),
      })
    } catch (error) {
      return Promise.reject(error)
    }
  }

  teamProfileGraphForWindow(
    request: TeamProfileGraphRequest,
    sink: RuntimeEventSink,
  ): Promise<TeamProfileGraphResult> {
    try {
      return teamProfileGraphForWindow(request, sink, {
        graphs: this.deps.teamProfileGraphs,
        revision: () => this.deps.teamProfileGraphRevision?.(),
        closed: () => this.host.launches().closed,
      })
    } catch (error) {
      return Promise.reject(error)
    }
  }

  searchPastWork(
    asAgent: string,
    words: string,
    profile?: string,
    cursor?: string,
    transcript?: PastWorkTranscriptScope,
  ): Promise<PastWorkSearchResult> {
    return this.host.workSearch().searchPastWork(asAgent, words, profile, cursor, transcript)
  }
}
