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
  oneNamingPerAnswer(
    // ⚑ **734 · handed in when a caller has already read the roster** — {@link digest} names a
    // proposer with it too — and built here, lazily, when it has not.
    identities?: () => readonly AgentIdentity[],
  ): (id: string) => string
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

  /**
   * Card 359 · the Dock's count, composed by the one composition inside the window worker's
   * incidents read, after the start-up reconciliation as the person's queue is. Main folds no holder
   * while a reader runs; with none, it composes on main as before.
   */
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

  /**
   * The rail can name recent conversations, and every one a person started, before their work and
   * state are folded: with many agents working, none of a person's own conversations may be among
   * the most recent.
   */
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

  /**
   * Both halves of one composition, with the worker read's conservative publication floor.
   * Main-side metadata and live facts may be later; they do not advance that floor. A listing
   * is complete only if every row was read.
   */
  async listConversations(): Promise<ListingAnswer> {
    let answer: PublishedListing
    try {
      answer = await this.host.readForWindow((floor): PublishedListing => {
        const { resumable, unresumable, complete } = this.host.theListing()
        // A successful listing resumes pending state delivery, including when the listing was cached.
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
        // ⚑ Card 589: a circle's incident is listed only while its circle stands, whatever the piece
        // reads as now; a valid wait is listed only as a circle.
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

  /**
   * ⚑ **One end of a spawn edge, named as far as this app can name it** (543).
   *
   * ⛔ **A conversation this app holds no row for still gets an edge**, with {@link SpawnEdge.provider}
   * null — the one null on that shape that is about the READ. ⚠️ Reachable only through a database
   * this app did not write, and it is a field rather than a refusal because a breadcrumb that
   * silently vanished would be worse than one saying it cannot name where it points.
   */
  spawnEdge(conversation: string): SpawnEdge {
    const binding = this.deps.store.conversationBinding(conversation)
    return {
      conversation,
      identity: binding?.identity ?? null,
      provider: binding?.provider ?? null,
      running: this.host.runningStateOf(conversation),
    }
  }

  /**
   * 🔴 **The digest: one window, one reading, derived on every call** (438, HO-025 §2 criteria
   * 16/18/19; one list since D-016).
   *
   * ## ⛔ Nothing is stored, and there is nowhere it could be
   *
   * ⚑ HO-024 §5.4: *"regenerate it from the ledger and get the same digest."* This issues the
   * store read, folds it and returns it, on every call. The store keeps the ledger rows it has
   * already read, since a ledger only grows; nothing keeps the fold's answer, which could differ
   * from what the ledger says now.
   *
   * ## ⚑ Every conversation an agent of this app holds, in one read
   *
   * ⛔ **One read, and {@link DigestReading.cost} carries its millisecond figure**, so a person
   * and a test can both see what is being claimed. ⚠️ What it cannot cover — a conversation no agent
   * of this app holds — is counted beside it ({@link DigestReading.heldByNoAgent}).
   *
   * ## ⚠️ The window is a person's, not an inference about their absence
   *
   * ⛔ **`430` searched the schema, the IPC surface and the renderer for a durable per-person
   * last-view marker and found none.** So this takes `[from, to)` from the caller and echoes it
   * back; {@link WINDOW_WAS_CHOSEN} is the sentence the surface says instead of *"while you were
   * away"*, and it lives in `shared/digest.ts` because it is a statement about the LEDGER.
   *
   * ## ⚠️ It reports and rules nothing
   *
   * ⛔ HO-024 §5.5: the Observer does not decide. This composes sentences out of rows and counts
   * what it cannot answer. Every act it might invite — answering, clearing, interrupting — is
   * somewhere else and is unchanged by this dispatch.
   */
  digest(from: number, to: number): DigestReading {
    // ⛔ **A window that is not a window is REFUSED, not answered empty.** `[from, to)` with
    // `to <= from` contains nothing, and a digest returning *"nothing this digest reads was
    // recorded"* for it would be a false statement about the ledger made out of a bad argument.
    // ⚠️ No surface can produce one — the card always derives `from` from `to` — so this is a
    // rail on the WIRE, where a hand-built payload arrives. The renderer turns the rejection
    // into `null`, which is *the read did not answer*, and that is the true picture.
    if (!(to > from) || to - from > MAX_DIGEST_SPAN_MS) {
      throw new Error(
        `a digest window must end after it starts and span at most ` +
          `${String(MAX_DIGEST_SPAN_MS)} ms: ${String(from)}..${String(to)}`,
      )
    }
    const identities = this.deps.store.agentIdentities()
    // ⚑ **One naming for the WHOLE reading**, which is `oneNamingPerAnswer`'s own rule: a
    // conversation appearing in many rows is read once, and a name cannot move between two lines of
    // one digest. 🔴 **734 · over the SAME roster read.**
    const name = this.host.oneNamingPerAnswer(() => identities)
    // ⛔ **`performance.now()`, not `Date.now()`.** The figure the card offers as criterion 19's
    // evidence is a sub-millisecond read, so a 1 ms clock reports `0 ms` on an empty database and
    // `0 ms` on a large one, and a number that cannot move is not evidence of anything.
    const started = performance.now()
    // 🔴 **D-017 · R8** — a conversation whose rows the fold cannot take is skipped, and said.
    const { read, distilled } = distilSkipping(this.deps.store.digestWindow(from, to), name)
    return {
      window: { from, to },
      limit: { says: WINDOW_WAS_CHOSEN },
      digest: {
        // ⛔ **Conversations the read actually COVERED**, counted off the rows rather than off a
        // session query — so a window in which they produced nothing reads zero here, which is
        // *"this window saw none of them"* and not *"there are none"*.
        sessions: new Set(read.rows.map((row) => row.sessionId)).size,
        // 🔴 **466 · the walk, minus its rows** — see `DigestRead`. ⛔ The three facts are taken
        // from the store's own walk and never recomputed here: `453`'s rule is that *"the party
        // that WALKED is the only one that can say what it walked"*, and a `ledgers` derived up
        // here off `read.rows` would be the same number as `sessions` wearing another name.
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
