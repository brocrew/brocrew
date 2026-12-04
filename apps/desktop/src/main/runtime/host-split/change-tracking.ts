import { ProviderLimitReads } from './provider-limits-and-person-reads'
import type { LaunchRegistry } from '../launch-registry'
import type { WindowReadCache } from '../../database/window-read-cache'
import type { WindowRoutingReads } from '../../db/window-routing-reads'
import { errorMessage } from '@brobot2/runtime/wire-values'
import {
  ASKS_A_PERSON_STEPS,
  GRANTS_MAY_MOVE,
  MOVES_A_LIVE_FACT,
  MOVES_A_PIECE_THAT_WAITS_ON_WHO_WROTE,
  MOVES_ITS_GIVERS_WAIT,
  MOVES_ITS_NAME,
  MOVES_WHAT_A_PERSON_IS_ASKED,
} from '../state-publication-inputs'
import type { RuntimeHostDeps } from '../host-dependencies'
import { ConversationIdle } from '../conversation-idle'
import type { ItsLedger, StateLedger, WorkOutOf } from '../work-records'
import { RUNTIME_CHANGE_SUBJECTS } from '../../../shared/runtime-ipc'
import type {
  AgentIdentity,
  RuntimeChangeMessage,
  AgentStateMoved,
} from '../../../shared/runtime-ipc'
import { LinkAnswers } from '../link-answers'
import { type KeptFile } from '../../../shared/runtime-ipc'
import type { StateWork } from '../../../shared/task-contracts'
import { rowsUnreadOnce } from '../../../shared/rows-unread'
import {
  type Committed,
  type CommittedRow,
  type WholeChange,
} from '../../database/committed-changes'
import { whatACommitShows } from '../../database/commit-shows'
import type { RowsUnread } from '../../../shared/rows-unread'
import type { PieceRow } from '../../../shared/task-contracts'
import { aWaitReads } from '../../../shared/questions'
import { WindowReadUnavailable } from '../../database/window-reads'
import type { LastReported } from '../../../shared/who-called-whom'
import type { PublicationEpoch } from '../../../shared/data-version'
import type { AgentState } from '../../../shared/agent-state-contracts'
import { whoseConversationIs, nameTheConversation, keptFileOf } from './whose-words'
import { type OwedQuestion, type OwedBy } from './deliveries'
import { type CardReads, type ListingReadFloor } from './answer-reads'
import { type HostedSession } from './hosted-session'
import { type ScheduleLevelsAtTheLaunch } from './wakes-and-restarts'
import { MAY_FREE_A_SERVICE } from './services-and-records'
import { type SessionSlot } from './session-slot'

type ChangeTrackingDeps = Pick<
  RuntimeHostDeps,
  'announce' | 'statesMoved' | 'store' | 'windowReader'
>

/** What ChangeTracking reaches in RuntimeHost, each read only when called. */
interface ChangeTrackingHost {
  aCardMayHaveEnded(conversation: string): void
  aRowWasWritten(conversation: string, event: CommittedRow): void
  aServiceMayTakeItsNext(conversation: string): void
  cardReads(): CardReads
  filesWereKept(piece: string, kept: readonly { readonly resource: string }[]): void
  itsNameMayHaveMoved(conversation: string): void
  ledgerAsKept(read: (id: string) => ItsLedger): (id: string) => ItsLedger
  moveTheListing(): void
  moveThePersons(): void
  oneLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => ItsLedger
  oneOwedReadPerAnswer(ledgerOf: (id: string) => StateLedger): OwedBy
  oneStateLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => StateLedger
  oneStateWorkOutReadPerAnswer(unread?: RowsUnread): WorkOutOf<StateWork>
  oneWorkOutReadPerAnswer(unread?: RowsUnread): WorkOutOf
  providerBlockDisclosure(
    ...args: Parameters<ProviderLimitReads['providerBlockDisclosure']>
  ): ReturnType<ProviderLimitReads['providerBlockDisclosure']>
  publishStateIfChanged(session: HostedSession): void
  readForWindow<T>(
    answer: (floor?: ListingReadFloor & { refresh: boolean }) => T,
    kind?: 'routes' | 'listing',
  ): Promise<T>
  reconcileWork(holders?: ReadonlySet<string>): void
  refreshWorkerReadings(recheck?: boolean): void
  sayWhatMoved(): Promise<void>
  stateMayHaveMoved(conversation: string): void
  stateOf(
    sessionId: string,
    reads: CardReads,
    unread: RowsUnread,
    ledger?: StateLedger,
    workOut?: WorkOutOf<StateWork>,
    owedBy?: OwedBy,
  ): AgentState
  statesThatMoved(asked: readonly string[]): readonly AgentStateMoved[]
  theAnswersItOwesMoved(conversation: string): void
  theOneInItsPlace(sessionId: string): string
  theWorkItGaveMoved(conversation: string): void
  whatWasKept(
    keptOn: readonly { readonly piece: string; readonly resources: readonly string[] }[],
  ): readonly KeptFile[]
  contextAsLastRead(): Map<
    string,
    { readonly through: number; readonly context: LastReported['context'] }
  >
  conversationIdle(): ConversationIdle
  filesToSay(): { readonly piece: string; readonly resources: readonly string[] }[]
  flushAgain(): boolean
  setFlushAgain(value: boolean): void
  flushAsked(): boolean
  setFlushAsked(value: boolean): void
  flushInFlight(): Promise<void> | undefined
  setFlushInFlight(value: Promise<void> | undefined): void
  heldAsLastRead(): Map<string, ReadonlyMap<string, string>>
  launches(): LaunchRegistry
  linkAnswers(): LinkAnswers
  owedAsLastRead(): Map<string, readonly OwedQuestion[]>
  owesTheAnswersOf(): Map<string, readonly string[]>
  profileOf(): (conversation: string) => string | null
  providerBlockSaid(): Map<string, string>
  publicationEpoch(): PublicationEpoch
  setPublicationEpoch(value: PublicationEpoch): void
  publicationSeq(): number
  setPublicationSeq(value: number): void
  repairingStartup(): boolean
  rosterAsLastAnnounced(): readonly AgentIdentity[] | null
  setRosterAsLastAnnounced(value: readonly AgentIdentity[] | null): void
  routedTo(): Map<string, Set<string>> | null
  setRoutedTo(value: Map<string, Set<string>> | null): void
  slots(): Map<string, SessionSlot>
  stateSaid(): Map<string, { readonly key?: string; readonly state: AgentState | null }>
  statesToAsk(): Set<string>
  waitAsLastRead(): Map<string, ItsLedger>
  waitsOnTheAnswerOf(): Map<string, string>
  waitsOnTheWorkOf(): Map<string, readonly string[]>
  windowReads(): WindowReadCache
  windowRoutingReads(): WindowRoutingReads
  workOutAsLastRead(): Map<string, readonly PieceRow[]>
}

/**
 * Noticing what changed: the commits and ledger writes the host hears, which conversations' states,
 * names and files may have moved, and the flush that announces them.
 */
export class ChangeTracking {
  constructor(
    private readonly readDeps: () => ChangeTrackingDeps,
    private readonly host: ChangeTrackingHost,
  ) {}

  private get deps(): ChangeTrackingDeps {
    return this.readDeps()
  }

  private get contextAsLastRead(): Map<
    string,
    { readonly through: number; readonly context: LastReported['context'] }
  > {
    return this.host.contextAsLastRead()
  }

  private get conversationIdle(): ConversationIdle {
    return this.host.conversationIdle()
  }

  private get filesToSay(): { readonly piece: string; readonly resources: readonly string[] }[] {
    return this.host.filesToSay()
  }

  private get flushAgain(): boolean {
    return this.host.flushAgain()
  }

  private set flushAgain(value: boolean) {
    this.host.setFlushAgain(value)
  }

  private get flushAsked(): boolean {
    return this.host.flushAsked()
  }

  private set flushAsked(value: boolean) {
    this.host.setFlushAsked(value)
  }

  private get flushInFlight(): Promise<void> | undefined {
    return this.host.flushInFlight()
  }

  private set flushInFlight(value: Promise<void> | undefined) {
    this.host.setFlushInFlight(value)
  }

  private get heldAsLastRead(): Map<string, ReadonlyMap<string, string>> {
    return this.host.heldAsLastRead()
  }

  private get launches(): LaunchRegistry {
    return this.host.launches()
  }

  private get linkAnswers(): LinkAnswers {
    return this.host.linkAnswers()
  }

  private get owedAsLastRead(): Map<string, readonly OwedQuestion[]> {
    return this.host.owedAsLastRead()
  }

  private get owesTheAnswersOf(): Map<string, readonly string[]> {
    return this.host.owesTheAnswersOf()
  }

  private get profileOf(): (conversation: string) => string | null {
    return this.host.profileOf()
  }

  private get providerBlockSaid(): Map<string, string> {
    return this.host.providerBlockSaid()
  }

  private get publicationEpoch(): PublicationEpoch {
    return this.host.publicationEpoch()
  }

  private set publicationEpoch(value: PublicationEpoch) {
    this.host.setPublicationEpoch(value)
  }

  private get publicationSeq(): number {
    return this.host.publicationSeq()
  }

  private set publicationSeq(value: number) {
    this.host.setPublicationSeq(value)
  }

  private get repairingStartup(): boolean {
    return this.host.repairingStartup()
  }

  private get rosterAsLastAnnounced(): readonly AgentIdentity[] | null {
    return this.host.rosterAsLastAnnounced()
  }

  private set rosterAsLastAnnounced(value: readonly AgentIdentity[] | null) {
    this.host.setRosterAsLastAnnounced(value)
  }

  private get routedTo(): Map<string, Set<string>> | null {
    return this.host.routedTo()
  }

  private set routedTo(value: Map<string, Set<string>> | null) {
    this.host.setRoutedTo(value)
  }

  private get slots(): Map<string, SessionSlot> {
    return this.host.slots()
  }

  private get stateSaid(): Map<
    string,
    { readonly key?: string; readonly state: AgentState | null }
  > {
    return this.host.stateSaid()
  }

  private get statesToAsk(): Set<string> {
    return this.host.statesToAsk()
  }

  private get waitAsLastRead(): Map<string, ItsLedger> {
    return this.host.waitAsLastRead()
  }

  private get waitsOnTheAnswerOf(): Map<string, string> {
    return this.host.waitsOnTheAnswerOf()
  }

  private get waitsOnTheWorkOf(): Map<string, readonly string[]> {
    return this.host.waitsOnTheWorkOf()
  }

  private get windowReads(): WindowReadCache {
    return this.host.windowReads()
  }

  private get windowRoutingReads(): WindowRoutingReads {
    return this.host.windowRoutingReads()
  }

  private get workOutAsLastRead(): Map<string, readonly PieceRow[]> {
    return this.host.workOutAsLastRead()
  }

  /**
   * 🔴 **Say that a population a window LISTS has moved** (534) — one of the two pushes this host
   * makes that are not about a conversation somebody is watching, and the one that carries no answer
   * (D-019's, {@link sayWhatMoved}, carries one).
   *
   * ## ⛔ What the category IS, so a future writer is not guessing (standing rule 20)
   *
   * 🔴 **637 · the list below is now FOUR answers, and the fourth is why.** ⛔ The three named
   * readings are all about CONVERSATIONS AS ROWS; {@link RuntimeHost.forestReading} is about
   * conversations as rows AND the work each one holds, so a durable WORK write moves it.
   *
   * ⛔ **`637` adds the READING and deliberately adds NO call site**, because `638` is the dispatch
   * that owns the write half and it landed a THIRD SUBJECT — `work`, at thirteen sites — rather
   * than widening `conversations`. ⚑ **That shape is better and it is the one that should land**:
   * a window that draws work re-reads on `work` alone instead of on every conversation-lifecycle
   * event. 🔴 Two mechanisms for one fact is `HO-095` §4, so this dispatch backed its own four
   * sites out rather than arriving beside them.
   *
   * ⚠️ **What `637` leaves here is the TEST a future writer applies**, which the three-answer
   * version got wrong in the direction standing rule 20 exists to catch: a `work_given` changes
   * none of the first three and does change the fourth.
   *
   * ⚠️ **A write belongs here when it changes what one of these FOUR answers**:
   * {@link RuntimeHost.resumableSessions}, {@link RuntimeHost.unresumableSessions},
   * {@link RuntimeHost.agentIdentities} and {@link RuntimeHost.forestReading}.
   * ⛔ **Not *"a write to the session table"*, and not *"a slot
   * mutation"*** — a reservation mutates the slot map and changes none of the three, because the
   * row is not written yet (`509` measured exactly that: a launch held at the provider's door is on
   * none of the lists that carry `running`).
   *
   * ⚑ **Over-announcing is free and correct; under-announcing is the defect.** The message carries
   * no state, so a window that re-reads and finds nothing changed has spent one call; a window that
   * is never told stays wrong until a person navigates. ⛔ **So nothing here asks whether the answer
   * REALLY moved** — that question is a second derivation of the answer, and the first one is the
   * read the window is about to make anyway.
   *
   * ## ⚠️ It swallows a throw, and that is not laziness
   *
   * ⛔ **This is called from inside a teardown, from inside a claim and from inside a launch.** A
   * dep that throws — a window destroyed between the guard and the send — must not be able to
   * strand a session, abort a close or lose a launch. ⚑ The composition root guards each window on
   * its own for the same reason `announceClosing` does; this is the belt behind it.
   */
  theWorldMoved(what: RuntimeChangeMessage['what']): void {
    if (what !== 'starred-conversations') {
      this.linkAnswers.invalidate()
      this.host.moveTheListing()
      this.host.moveThePersons()
    }
    // ⚑ **D-019 · the roster names whoever a question waits on** (*waiting on an answer from Ada*) —
    // ⚑ and D-036 whoever holds work given out (*waiting on <name>*) — asked here, where every
    // roster change is announced, rather than at each of its sites.
    if (what === 'agents') this.namesMayHaveMoved()
    try {
      this.deps.announce?.(
        what === 'persons' || what === 'conversations'
          ? { what, published: { epoch: this.publicationEpoch, seq: this.publicationSeq } }
          : { what },
      )
    } catch (error) {
      console.warn(`runtime host could not announce that ${what} moved: ${errorMessage(error)}`)
    }
  }

  /**
   * 🔴 **541 · only the PUBLICATION of this conversation's state is asked for** — the path
   * {@link stateMayHaveMoved} ends in, without what it does first (the listing, the persons, the idle
   * countdown, the service's next piece). ⚑ A reply's text edge changes what the state says and
   * nothing a lifecycle reads, so it must not be one more wake for them. A host without a state
   * listener skips it.
   */
  theStateWasAskedFor(conversation: string): void {
    if (this.deps.statesMoved === undefined) return
    this.statesToAsk.add(conversation)
    this.askTheFlush()
  }

  /**
   * 🔴 **D-019 · a fact this conversation's one state is read from may have moved** — noted, and
   * asked once the loop has finished what it is doing ({@link sayWhatMoved}).
   *
   * ⚑ **One flush per turn of the loop, armed by a mark and never by a clock**: a burst of provider
   * events is delivered in one stretch of microtasks, and `setImmediate` runs once after all of
   * them, where a microtask would run between each pair. ⚑ **After the write, always** —
   * {@link theWorldMoved}'s rule — because the flush runs after the synchronous stretch that wrote.
   * A host without a state listener skips state publication.
   *
   * Live eligibility updates the idle countdown before publication can coalesce or wait for a
   * window read. A mark while still eligible leaves the original deadline in place.
   */
  stateMayHaveMoved(conversation: string): void {
    this.linkAnswers.invalidate()
    this.host.moveTheListing()
    this.host.moveThePersons()
    this.host.aServiceMayTakeItsNext(conversation)
    this.conversationIdle.countTheIdleMinutes(conversation)
    this.theStateWasAskedFor(conversation)
  }

  /**
   * 🔴 **D-026 · R3 — files were kept on this piece, and every window is told**, on
   * `runtime:states`, at the flush this asks for ({@link sayWhatMoved}). ⚑ Called for the files each
   * commit kept ({@link heardACommit}), so a refused call, and a write that failed, tell nobody.
   * ⛔ No dep, no mark ({@link stateMayHaveMoved}'s rule).
   */
  filesWereKept(piece: string, kept: readonly { readonly resource: string }[]): void {
    if (this.deps.statesMoved === undefined || kept.length === 0) return
    this.filesToSay.push({ piece, resources: kept.map((one) => one.resource) })
    this.askTheFlush()
  }

  /**
   * ⚑ **D-019 · one flush per turn of the loop, armed by a mark** — {@link stateMayHaveMoved}'s or,
   * D-026, {@link filesWereKept}'s.
   */
  askTheFlush(): void {
    if (this.flushAsked) {
      if (this.flushInFlight !== undefined) this.flushAgain = true
      return
    }
    this.flushAsked = true
    setImmediate(() => {
      this.flushInFlight = Promise.resolve()
        .then(() => this.host.sayWhatMoved())
        .catch((error: unknown) => {
          console.warn(`runtime host could not flush changed states: ${errorMessage(error)}`)
        })
        .finally(() => {
          this.flushInFlight = undefined
          this.flushAsked = false
          if (this.flushAgain && !this.launches.closed) {
            this.flushAgain = false
            this.askTheFlush()
          }
        })
    })
  }

  /**
   * ⚑ **D-019 · what this conversation is CALLED moved** — its piece, or who stands in its place —
   * so every conversation waiting on its answer says a new name ({@link waitsOnTheAnswerOf}).
   * ⚑ D-036 · and every conversation waiting on work it holds ({@link waitsOnTheWorkOf}).
   */
  itsNameMayHaveMoved(conversation: string): void {
    for (const [asker, owes] of this.waitsOnTheAnswerOf) {
      if (owes === conversation) this.host.stateMayHaveMoved(asker)
    }
    for (const [giver, holders] of this.waitsOnTheWorkOf) {
      if (holders.includes(conversation)) this.host.stateMayHaveMoved(giver)
    }
    // ⚑ **F036 · and every conversation that owes it an answer**, which names it.
    for (const [answerer, askers] of this.owesTheAnswersOf) {
      if (
        askers.some(
          (asker) => asker === conversation || this.host.theOneInItsPlace(asker) === conversation,
        )
      ) {
        this.host.stateMayHaveMoved(answerer)
      }
    }
  }

  /**
   * ⚑ **D-019 · the roster was announced: the conversations waiting on an answer from an agent it
   * now calls something else are asked again** ({@link waitsOnTheAnswerOf}) — ⚑ D-036 · and those
   * waiting on work out with one ({@link waitsOnTheWorkOf}) — and only those.
   *
   * ⚑ **Most roster announcements rename nobody** — a start, a model, a capability, a memory — and
   * asking a conversation nothing runs reads its ledger (0.2–0.4 s on an 88k-event one). So each
   * answer-giver, and each holder of work, is named against the roster the last announcement read
   * ({@link rosterAsLastAnnounced}) and against this one, in {@link whoOwesIt}'s own words, and
   * only a name that differs asks the conversations waiting on it.
   *
   * ⛔ **It never throws** — {@link theWorldMoved} runs inside a teardown. ⚑ The roster is kept only
   * once every asker was compared, so a comparison a failed read cut short is made again at the next
   * announcement.
   */
  namesMayHaveMoved(): void {
    if (this.deps.statesMoved === undefined) return
    try {
      const roster = this.deps.store.agentIdentities()
      const before = this.rosterAsLastAnnounced
      const renamed = (conversation: string): boolean => {
        if (before === null) return true
        const profile = this.profileOf(conversation)
        const called = (names: readonly AgentIdentity[]): string =>
          nameTheConversation(whoseConversationIs(profile, names))
        return called(before) !== called(roster)
      }
      for (const [asker, owes] of this.waitsOnTheAnswerOf) {
        if (renamed(owes)) this.host.stateMayHaveMoved(asker)
      }
      for (const [giver, holders] of this.waitsOnTheWorkOf) {
        if (holders.some(renamed)) this.host.stateMayHaveMoved(giver)
      }
      // ⚑ **F036** — and those owing an answer to a conversation it now calls something else.
      for (const [answerer, askers] of this.owesTheAnswersOf) {
        if (askers.some((asker) => renamed(this.host.theOneInItsPlace(asker)))) {
          this.host.stateMayHaveMoved(answerer)
        }
      }
      this.rosterAsLastAnnounced = roster
    } catch (error) {
      console.warn(`runtime host could not tell whose name moved: ${errorMessage(error)}`)
    }
  }

  /**
   * Each commit the store records, once ({@link SessionStore.onCommitted}): what its rows move or
   * name, the files it keeps and the ledgers it changes whole. Staged rebuild batches move nothing a
   * window reads. ⛔ A resync forgets every kept reading ({@link everyKeptReadingIsStale}). No throws.
   */
  heardACommit(change: Committed): void {
    try {
      if (change.resync) {
        const { run, n } = this.publicationEpoch
        this.publicationEpoch = { run, n: n + 1, reason: 'resync' }
        this.host.moveTheListing()
        this.everyKeptReadingIsStale()
        return
      }
      const shows = whatACommitShows(change)
      if (shows.seen) this.host.moveTheListing()
      for (const row of change.rows) this.host.aRowWasWritten(row.session, row)
      if (change.rows.some((row) => row.opensItsConversation)) this.theWorldMoved('conversations')
      if (
        shows.personsMoved ||
        change.rows.some(
          (row) =>
            MOVES_WHAT_A_PERSON_IS_ASKED.has(row.rowType) &&
            (row.rowType !== 'status' || aWaitReads(row.rowType, row.state)) &&
            (row.rowType !== 'work_reconciliation' || ASKS_A_PERSON_STEPS.has(row.step ?? '')),
        )
      )
        this.theWorldMoved('persons')
      const kept = new Map<string, { resource: string }[]>()
      for (const { piece, resource } of change.kept) {
        const resources = kept.get(piece)
        if (resources === undefined) kept.set(piece, [{ resource }])
        else resources.push({ resource })
      }
      for (const [piece, resources] of kept) this.host.filesWereKept(piece, resources)
      for (const [session, why] of shows.whole) this.aWholeLedgerChanged(session, why)
    } catch (error) {
      console.warn(`runtime host could not follow a committed change: ${errorMessage(error)}`)
    }
  }

  /**
   * A ledger changed with no row each: an import, a promoted rebuild or a delete — or its listing
   * state moved, as a rebuild begins or fails.
   *
   * ⚑ What it waits on, and what the conversations waiting on it call it, may have moved, and so may
   * the work its givers wait on and the questions others owe it: each is forgotten and asked again.
   * ⚑ An import can also bring a question routed to a conversation no kept edge names, so every
   * running conversation's owed questions are folded again, and the routing map is seeded afresh.
   * A promotion only drops rows this app wrote, and a delete only removes edges: their dependents
   * are asked again, and the deleting door forgets the conversations themselves
   * ({@link forgetTheConversations}).
   */
  aWholeLedgerChanged(session: string, why: WholeChange): void {
    // A rebuild beginning or failing is announced by the door that runs it.
    if (why === 'listing') return
    if (why !== 'deleted') {
      this.waitAsLastRead.delete(session)
      this.owedAsLastRead.delete(session)
      this.contextAsLastRead.delete(session)
      this.host.stateMayHaveMoved(session)
    }
    this.host.itsNameMayHaveMoved(session)
    for (const [giver, holders] of this.waitsOnTheWorkOf) {
      if (holders.includes(session)) this.host.theWorkItGaveMoved(giver)
    }
    for (const [answerer, askers] of this.owesTheAnswersOf) {
      if (askers.includes(session)) this.host.theAnswersItOwesMoved(answerer)
    }
    // A rebuilt ledger carries no routing this app wrote, so only an import can add an edge.
    if (why !== 'imported') return
    this.routedTo = null
    for (const [conversation, slot] of this.slots) {
      if (slot.session !== null) this.host.theAnswersItOwesMoved(conversation)
    }
  }

  /**
   * Another connection committed: nothing kept from the ledgers can be trusted, so every reading is
   * forgotten, every running conversation is asked again, and every population is announced.
   */
  everyKeptReadingIsStale(): void {
    this.waitAsLastRead.clear()
    this.workOutAsLastRead.clear()
    this.owedAsLastRead.clear()
    this.contextAsLastRead.clear()
    this.heldAsLastRead.clear()
    this.routedTo = null
    for (const [conversation, slot] of this.slots) {
      if (slot.session !== null) this.host.stateMayHaveMoved(conversation)
    }
    for (const what of RUNTIME_CHANGE_SUBJECTS) this.theWorldMoved(what)
  }

  /**
   * 🔴 **D-019 · a row went into this conversation's ledger: what it can move in the one state.**
   * Called for each row of each commit the store records ({@link heardACommit}), whichever door
   * wrote it, once it is committed. Startup repairs invalidate reads without starting services.
   *
   *  - **a row its wait reads select** ({@link aWaitReads}) — who owes it the next move may have
   *    moved, so what was kept of those reads is forgotten ({@link waitAsLastRead});
   *  - **a live fact** ({@link MOVES_A_LIVE_FACT}) — a status, a level, an ask against its rules;
   *  - ⚑ **F097 · a row that can move whether a piece it holds waits on the person who wrote to it**
   *    ({@link MOVES_A_PIECE_THAT_WAITS_ON_WHO_WROTE});
   *  - **its piece, or its replacement** ({@link MOVES_ITS_NAME}) — the name the conversations
   *    waiting on its answer say, ⚑ and D-036 those waiting on work it holds;
   *  - ⚑ **D-036 · a row that opens or ends a piece another conversation gave it**
   *    ({@link MOVES_ITS_GIVERS_WAIT}) — what that giver waits on; ⚑ and its replacement — the work it
   *    and the one in its place gave out.
   *
   * ⛔ Any other row — the provider's text, tool calls, tokens — marks nothing.
   */
  aRowWasWritten(conversation: string, event: CommittedRow): void {
    const type = event.rowType
    if (
      !this.repairingStartup &&
      (type === 'work_replied' ||
        type === 'work_closed' ||
        type === 'work_taken_back' ||
        type === 'request_resolved' ||
        type === 'question_withdrawn' ||
        type === 'request_interrupted' ||
        type === 'question_recipient_ended')
    )
      queueMicrotask(() => this.host.reconcileWork(new Set([conversation])))
    if (!this.repairingStartup && MAY_FREE_A_SERVICE.has(type))
      this.host.aServiceMayTakeItsNext(conversation)
    // 🔴 **W4.189 · a piece given or ended moves the grants a window is shown**, read again once
    // this stretch is over.
    if (GRANTS_MAY_MOVE.has(type)) {
      const live = this.slots.get(conversation)?.session ?? null
      if (live !== null) {
        live.grants = undefined
        queueMicrotask(() => this.host.publishStateIfChanged(live))
      }
    }
    if (aWaitReads(type, event.state)) {
      this.waitAsLastRead.delete(conversation)
      this.host.stateMayHaveMoved(conversation)
      this.host.aCardMayHaveEnded(conversation)
    } else if (MOVES_A_LIVE_FACT.has(type) || MOVES_A_PIECE_THAT_WAITS_ON_WHO_WROTE.has(type)) {
      this.host.stateMayHaveMoved(conversation)
    }
    if (MOVES_ITS_NAME.has(type)) this.host.itsNameMayHaveMoved(conversation)
    // ⚑ **F036 · a question put to another conversation moves what THAT one owes** — routed to it
    // ({@link RequestRoutedEvent.parent}), or, for one already noted as owing, any row that moves
    // this asker's questions: an answer, a decline, a withdrawal, an ending.
    if (type === 'request_routed' && event.parent !== undefined && event.to !== undefined) {
      // ⚑ Kept up to date once seeded; before that, the seed reads this row. ⚑ Only a routing that
      // could be owed — one to a person never is ({@link SessionStore.whoRoutedToWhom}).
      if (this.routedTo !== null && event.to !== 'a-person') {
        const askers = this.routedTo.get(event.parent)
        if (askers === undefined) this.routedTo.set(event.parent, new Set([conversation]))
        else askers.add(conversation)
      }
      // ⚑ Only a question put to it as the parent or by name is owed: a person's is not.
      if (event.to !== 'a-person')
        this.host.theAnswersItOwesMoved(this.host.theOneInItsPlace(event.parent))
    }
    // ⚑ …and its status: a provider's own question is owed only while its asker is parked on it.
    if (aWaitReads(type, event.state) || type === 'status') {
      for (const [answerer, askers] of this.owesTheAnswersOf) {
        if (askers.includes(conversation)) this.host.theAnswersItOwesMoved(answerer)
      }
    }
    // ⚑ **D-036 · a piece's row moves what its giver waits on** — the giver's own ledger took no
    // row that moves it.
    if (MOVES_ITS_GIVERS_WAIT.has(type) && event.piece !== undefined)
      this.itsGiversWaitMayHaveMoved(event.piece)
    // ⚑ **D-036 · a replacement moves the work each of the two gave out**: the old one's is the new
    // one's now ({@link theIdsItStandsFor}), and the new one derived its first word before it was.
    if (type === 'replaced_by' && event.replacedBy !== undefined) {
      this.host.refreshWorkerReadings(true)
      this.host.theWorkItGaveMoved(conversation)
      this.host.theWorkItGaveMoved(event.replacedBy)
      // ⚑ **F036 · and the questions each of the two owes**, for the same reason.
      this.host.theAnswersItOwesMoved(conversation)
      this.host.theAnswersItOwesMoved(event.replacedBy)
    }
  }

  /**
   * ⚑ **F036 · the questions this conversation owes an answer to moved** — what was kept of them
   * goes ({@link owedAsLastRead}), and only that: its own ledger took no row that moves them. It is
   * asked.
   */
  theAnswersItOwesMoved(conversation: string): void {
    this.owedAsLastRead.delete(conversation)
    this.host.stateMayHaveMoved(conversation)
  }

  /**
   * ⚑ **D-036 · the giver of this piece may wait on something else now** — the one in its place
   * ({@link theOneInItsPlace}), which counts the work it gave. ⚑ A piece a person gave, and a give
   * whose row never went down, have no giver to ask. ⛔ **It never throws** — {@link aRowWasWritten}
   * runs inside a teardown.
   */
  itsGiversWaitMayHaveMoved(piece: string): void {
    try {
      const giver = this.deps.store.workById(piece)?.givenBy ?? null
      if (giver !== null) this.host.theWorkItGaveMoved(this.host.theOneInItsPlace(giver))
    } catch (error) {
      console.warn(`runtime host could not tell who gave ${piece}: ${errorMessage(error)}`)
    }
  }

  /**
   * ⚑ **D-036 · the work this conversation gave out moved** — what was kept of it goes
   * ({@link workOutAsLastRead}), and only that: its own ledger took no row that moves it. It is
   * asked.
   */
  theWorkItGaveMoved(conversation: string): void {
    this.workOutAsLastRead.delete(conversation)
    this.host.stateMayHaveMoved(conversation)
  }

  /**
   * Publish marked states and newly kept files together, only when there is something to say.
   * Read each half independently: a failure must not discard the other. This immediate
   * callback must not escape with an exception, and quit must not read a closing database.
   */
  async sayWhatMoved(): Promise<void> {
    if (this.launches.closed) return
    // Another connection's commit is heard before what moved is said.
    this.deps.store.checkCommitted()
    const asked = [...this.statesToAsk]
    this.statesToAsk.clear()
    const resourcesByPiece = new Map<string, Set<string>>()
    for (const { piece, resources } of this.filesToSay.splice(0)) {
      let kept = resourcesByPiece.get(piece)
      if (kept === undefined) resourcesByPiece.set(piece, (kept = new Set()))
      for (const resource of resources) kept.add(resource)
    }
    const keptOn = [...resourcesByPiece].map(([piece, resources]) => ({
      piece,
      resources: [...resources],
    }))
    const say = this.deps.statesMoved
    if (say === undefined || this.launches.closed) return
    const publish = (moved: readonly AgentStateMoved[], kept: readonly KeptFile[]): void => {
      if (moved.length === 0 && kept.length === 0) return
      // A push is newer than every answer composed before it, so it moves the sequence once.
      const published = { epoch: this.publicationEpoch, seq: ++this.publicationSeq }
      try {
        say({ moved, kept, published })
      } catch (error) {
        for (const { conversation } of moved) {
          this.stateSaid.delete(conversation)
          this.statesToAsk.add(conversation)
        }
        this.filesToSay.push(...keptOn)
        console.warn(`runtime host could not tell the windows what moved: ${errorMessage(error)}`)
      }
    }
    if (this.deps.windowReader === undefined) {
      publish(this.host.statesThatMoved(asked), this.host.whatWasKept(keptOn))
      return
    }
    if (asked.length === 0 && keptOn.length === 0) return
    try {
      if (keptOn.length === 0) {
        await this.host.readForWindow(() => publish(this.host.statesThatMoved(asked), []))
        return
      }
      await this.windowReads.query(
        {
          kind: 'publication',
          kept: keptOn.map(({ piece, resources }) => ({ piece, resources: [...resources] })),
        },
        (reading) => {
          if (reading.kind !== 'publication') throw new WindowReadUnavailable()
          const moved =
            reading.states === null
              ? []
              : this.windowRoutingReads.run(reading.states, () => this.host.statesThatMoved(asked))
          if (reading.states === null) for (const id of asked) this.statesToAsk.add(id)
          this.filesToSay.push(...keptOn.filter(({ piece }) => reading.failedFiles.includes(piece)))
          publish(
            moved,
            reading.files.map((file) => keptFileOf(file, reading.roster)),
          )
        },
      )
    } catch (error) {
      if (this.launches.closed) return
      for (const id of asked) this.statesToAsk.add(id)
      this.filesToSay.push(...keptOn)
      console.warn(`runtime host could not read changed states: ${errorMessage(error)}`)
    }
  }

  /**
   * Recompute marked conversations through stateOf, reusing the running slots' wait
   * and work caches until their inputs are invalidated; stopped conversations read afresh.
   * Invalidation must republish even an equal state to clear the windows' pending UNKNOWN.
   * Unmarked stream frames cause no state read. A failed shared read keeps the marks;
   * a failed conversation read costs only its own state, and retries on a later trigger.
   */
  statesThatMoved(asked: readonly string[]): readonly AgentStateMoved[] {
    if (asked.length === 0) return []
    let reads: CardReads
    try {
      reads = this.host.cardReads()
    } catch (error) {
      console.warn(`runtime host could not say what its agents are doing: ${errorMessage(error)}`)
      for (const conversation of asked) this.statesToAsk.add(conversation)
      return []
    }
    const unread = rowsUnreadOnce()
    const read = this.host.oneLedgerReadPerAnswer(unread)
    const workOut = this.windowRoutingReads.active
      ? this.host.oneStateWorkOutReadPerAnswer(unread)
      : this.workOutAsKept(this.host.oneWorkOutReadPerAnswer(unread))
    // ⚑ **F036 · each asker's ledger as this flush reads it**, shared with that asker's own state.
    const snapshotRead = this.windowRoutingReads.active
      ? this.host.oneStateLedgerReadPerAnswer(unread)
      : undefined
    const owed =
      snapshotRead === undefined
        ? this.owedAsKept(this.host.oneOwedReadPerAnswer(this.host.ledgerAsKept(read)))
        : this.host.oneOwedReadPerAnswer(snapshotRead)
    const moved: AgentStateMoved[] = []
    for (const conversation of asked) {
      try {
        const runs = this.slots.has(conversation)
        const fullLedger =
          snapshotRead === undefined
            ? ((runs ? this.waitAsLastRead.get(conversation) : undefined) ?? read(conversation))
            : undefined
        const ledger = snapshotRead?.(conversation) ?? fullLedger ?? read(conversation)
        if (runs && fullLedger !== undefined) this.waitAsLastRead.set(conversation, fullLedger)
        const state = this.host.stateOf(conversation, reads, unread, ledger, workOut, owed)
        const limits = this.host.providerBlockDisclosure(conversation)
        const said = JSON.stringify({ state, ...limits })
        if (this.stateSaid.get(conversation)?.key === said) continue
        this.stateSaid.set(conversation, { key: said, state })
        this.providerBlockSaid.set(conversation, JSON.stringify(limits))
        moved.push({ conversation, state, ...limits })
      } catch (error) {
        this.statesToAsk.add(conversation)
        console.warn(
          `runtime host could not say what ${conversation} is doing: ${errorMessage(error)}`,
        )
      }
    }
    return moved
  }

  /**
   * ⚑ **D-036 · the open work a conversation gave out, as {@link workOutAsLastRead} keeps it while
   * it runs** — else as `read` reads it, kept from then on for one that runs. ⚑ Read only when
   * asked, so a state that needs none of it ({@link whoOwesIt}: one in another's place) reads none.
   */
  workOutAsKept(read: WorkOutOf): WorkOutOf {
    return (id) => {
      const runs = this.slots.has(id)
      const workOut = (runs ? this.workOutAsLastRead.get(id) : undefined) ?? read(id)
      if (runs) this.workOutAsLastRead.set(id, workOut)
      return workOut
    }
  }

  /**
   * ⚑ **F036 · the questions a conversation owes an answer to, as {@link owedAsLastRead} keeps them
   * while it runs** — else as `read` reads them, kept from then on for one that runs.
   */
  owedAsKept(read: OwedBy): OwedBy {
    if (this.windowRoutingReads.active) return read
    return (id) => {
      const runs = this.slots.has(id)
      const owed = (runs ? this.owedAsLastRead.get(id) : undefined) ?? read(id)
      if (runs) this.owedAsLastRead.set(id, owed)
      return owed
    }
  }

  /**
   * ⚑ **D-026 · the files kept since the last flush, as the door answers them** — each marked
   * piece's files read with `SessionStore.filesKept`, less those this flush was not told of, and
   * mapped by {@link keptFileOf}: a pushed row IS the door's row.
   *
   * ⛔ **It never throws** ({@link sayWhatMoved}'s rule). A piece that cannot be read costs its own
   * files and no other's, warned — {@link statesThatMoved}'s rule, per piece; the roster every row
   * is named by, when it cannot be read, costs this flush's files. ⚠️ A window's own `filesKept`
   * read finds them once that read succeeds — after a failure that passes, never for a chain this
   * database cannot walk, on which that read throws too. ⚑ None kept, nothing read.
   */
  whatWasKept(
    keptOn: readonly { readonly piece: string; readonly resources: readonly string[] }[],
  ): readonly KeptFile[] {
    if (keptOn.length === 0) return []
    let roster: readonly AgentIdentity[]
    try {
      roster = this.deps.store.agentIdentities()
    } catch (error) {
      console.warn(`runtime host could not say which files were kept: ${errorMessage(error)}`)
      return []
    }
    return keptOn.flatMap(({ piece, resources }) => {
      try {
        return this.deps.store
          .filesKept({ scope: 'piece', piece })
          .filter((row) => resources.includes(row.resource.resource))
          .map((row) => keptFileOf(row, roster))
      } catch (error) {
        console.warn(
          `runtime host could not say which files were kept on ${piece}: ${errorMessage(error)}`,
        )
        return []
      }
    })
  }

  /**
   * Every conversation's newest schedule level, for the launch; `null`, said once, when it cannot
   * be read — then no wake-up is armed and none is counted on. ⛔ It never throws.
   */
  theScheduleLevelsAtTheLaunch(): ScheduleLevelsAtTheLaunch | null {
    try {
      return this.deps.store.newestScheduleLevels()
    } catch (error) {
      console.warn(
        `runtime host could not read what its conversations have scheduled: ${errorMessage(error)}`,
      )
      return null
    }
  }
}
