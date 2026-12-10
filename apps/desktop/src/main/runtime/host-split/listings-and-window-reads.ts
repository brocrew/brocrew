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
import { aPersonCanActOn, type WorkIncident } from '../../../shared/work-incidents'
import type { PublicationEpoch } from '../../../shared/data-version'
import {
  RECENT_CONVERSATION_PAGE_SIZE,
  type ListingAnswer,
  type ListingRefused,
  type PublishedListing,
  type RecentConversation,
} from '../../../shared/listing-published'
import { type PersonsQueueRefused } from '../../../shared/persons-published'
import { distilSkipping } from '../digest'
import { MAX_DIGEST_SPAN_MS, WINDOW_WAS_CHOSEN, type DigestReading } from '../../../shared/digest'
import type { QueuedMessage } from '../queued-message'
import { type KeptCuts } from '../../turns-the-app-cut-file'
import { type ListingReadFloor } from './answer-reads'
import { type WakeUp } from './wakes-and-restarts'
import { type SessionSlot } from './session-slot'
import { Reconciliation } from './reconciliation'
import type { LaunchRegistry } from '../launch-registry'

type ListingsAndWindowReadsDeps = Pick<
  RuntimeHostDeps,
  | 'filesLibraries'
  | 'filesLibraryRevision'
  | 'store'
  | 'teamProfileGraphRevision'
  | 'teamProfileGraphs'
  | 'windowReader'
>

/** What ListingsAndWindowReads reaches in RuntimeHost, each read only when called. */
interface ListingsAndWindowReadsHost {
  aCircleStands(piece: string, waitKey: string, current: ReconciliationPiece): CircleStands
  askTheFlush(): void
  beginTheDeferredStartup(): void
  incidentsForWindow<T>(compose: () => T, onMain?: () => T): Promise<T>
  oneNamingPerAnswer(identities?: () => readonly AgentIdentity[]): (id: string) => string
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
  runningStateOf(sessionId: string): RunningState
  shown<Row>(walk: LedgerWalk<Row>, conversationOf: (row: Row) => string): LedgerWalk<Row>
  theIdsItStandsFor(sessionId: string): readonly string[]
  theListing(): {
    readonly at: number
    readonly resumable: ResumableSessionInfo[]
    readonly unresumable: UnresumableSessionInfo[]
    readonly complete: boolean
  }
  whatToCallTheConversation(conversation: string): string
  workIncidentsForAPerson(): LedgerWalk<WorkIncident>
  waitingOnAPerson(): number
  workRunningElsewhere(): ReturnType<typeof workRunningElsewhere>
  aReopenIsBeingDecidedFor(): Map<string, number>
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

/** The reads a window asks of the host: the conversation listings, a person's work incidents, the digest, and the kept-file, library, team and past-work reads. */
export class ListingsAndWindowReads {
  constructor(
    private readonly readDeps: () => ListingsAndWindowReadsDeps,
    private readonly host: ListingsAndWindowReadsHost,
  ) {}

  private get deps(): ListingsAndWindowReadsDeps {
    return this.readDeps()
  }

  private get aReopenIsBeingDecidedFor(): Map<string, number> {
    return this.host.aReopenIsBeingDecidedFor()
  }

  private get archived(): ArchivedConversations {
    return this.host.archived()
  }

  private get arrivals(): Map<string, Promise<void>> {
    return this.host.arrivals()
  }

  private get cutsAreReadable(): boolean {
    return this.host.cutsAreReadable()
  }

  private get cutsKept(): KeptCuts {
    return this.host.cutsKept()
  }

  private get heldAtAStop(): Map<string, QueuedMessage[]> {
    return this.host.heldAtAStop()
  }

  private get keptFiles(): KeptFiles {
    return this.host.keptFiles()
  }

  private get launches(): LaunchRegistry {
    return this.host.launches()
  }

  private get publicationEpoch(): PublicationEpoch {
    return this.host.publicationEpoch()
  }

  private get publicationSeq(): number {
    return this.host.publicationSeq()
  }

  private get reopeningForWhatWaited(): Set<string> {
    return this.host.reopeningForWhatWaited()
  }

  private get slots(): Map<string, SessionSlot> {
    return this.host.slots()
  }

  private get startsInFlight(): Map<string, Promise<string>> {
    return this.host.startsInFlight()
  }

  private get statesToAsk(): Set<string> {
    return this.host.statesToAsk()
  }

  private get wakeUps(): Map<string, WakeUp> {
    return this.host.wakeUps()
  }

  private get workSearch(): WorkSearch {
    return this.host.workSearch()
  }

  private get workspaceReads(): WorkspaceReads {
    return this.host.workspaceReads()
  }

  waitingOnAPersonForTheDock(initial: Promise<void> | undefined): number | Promise<number> {
    if (this.deps.windowReader === undefined) return this.host.waitingOnAPerson()
    return (initial ?? Promise.resolve()).then(() =>
      this.host.incidentsForWindow(() => this.host.waitingOnAPerson()),
    )
  }

  /** Reads historical incident facts off main before composing with the current live state. */
  async workIncidentsForWindow(): Promise<LedgerWalk<WorkIncident>> {
    return this.host.incidentsForWindow(
      () => this.readWorkIncidentsForAPerson(),
      () => this.host.workIncidentsForAPerson(),
    )
  }

  listRecentConversations(): readonly RecentConversation[] {
    const { store } = this.deps
    const catalogued = [
      ...store.resumable(),
      ...store.unresumable().filter((row) => !row.foundInUserHome && !row.restoredFromBundle),
    ]
      .filter((row) => !this.archived.has(row.sessionId))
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
        if ([...resumable, ...unresumable].some((row) => this.statesToAsk.has(row.sessionId)))
          this.host.askTheFlush()
        const seq = floor?.seq ?? this.publicationSeq
        return {
          resumable,
          unresumable,
          ...(floor === undefined ? {} : { readAsOf: floor.read, refresh: floor.refresh }),
          published: {
            epoch: floor?.epoch ?? this.publicationEpoch,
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
      published: { epoch: this.publicationEpoch, seq: this.publicationSeq },
    }
  }

  personsQueueRefused(because: string): PersonsQueueRefused {
    return {
      refused: because,
      published: { epoch: this.publicationEpoch, seq: this.publicationSeq },
    }
  }

  /** The live facts an incidents reading consults for these holders, as one comparable string. */
  incidentsLiveFacts(holders: ReadonlySet<string>): string {
    const elsewhere = this.host.workRunningElsewhere()
    return JSON.stringify(
      [...holders].sort().map((holder) => {
        const slot = this.slots.get(holder)
        const session = slot?.session ?? null
        return [
          holder,
          elsewhere.has(holder),
          this.aReopenIsBeingDecidedFor.has(holder),
          this.reopeningForWhatWaited.has(holder),
          this.startsInFlight.has(holder),
          this.arrivals.has(holder),
          this.heldAtAStop.get(holder)?.length ?? 0,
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
          this.wakeUps.get(holder)?.level?.jobs.map((one) => one.id) ?? null,
          this.cutsAreReadable ? (this.cutsKept.cuts[holder] ?? null) : 'unreadable',
          this.archived.has(holder),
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
        rows: rows.sort((a, b) => a.since - b.since || a.piece.localeCompare(b.piece)),
      },
      (one) => one.holder,
    )
  }

  forestNodes(
    drawn: readonly string[],
    conversations: readonly string[],
  ): Promise<ForestNodesPage> {
    return this.workspaceReads.forestNodes(drawn, conversations)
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
    return this.keptFiles.readResource(resourceId)
  }

  filesLibraryForWindow(
    request: FilesLibraryRequest,
    sink: RuntimeEventSink,
  ): Promise<FilesLibraryResult> {
    try {
      return filesLibraryForWindow(request, sink, {
        libraries: this.deps.filesLibraries,
        revision: () => this.deps.filesLibraryRevision?.(),
        closed: () => this.launches.closed,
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
        closed: () => this.launches.closed,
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
    return this.workSearch.searchPastWork(asAgent, words, profile, cursor, transcript)
  }
}
