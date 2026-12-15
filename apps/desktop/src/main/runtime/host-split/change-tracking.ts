import { ProviderLimitReads } from './provider-limits-and-person-reads'
import type { LaunchRegistry } from '../launch-registry'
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
  RuntimeEventMessage,
  AgentStateMoved,
} from '../../../shared/runtime-ipc'
import { LinkAnswers } from '../link-answers'
import { type KeptFile } from '../../../shared/runtime-ipc'
import type { StateWork } from '../../../shared/task-contracts'
import { rowsUnreadOnce } from '../../../shared/rows-unread'
import {
  type WindowReadCache,
  type WindowRoutingReads,
  type Committed,
  type CommittedRow,
  type WholeChange,
  whatACommitShows,
  WindowReadUnavailable,
} from '../../database/index'
import type { RowsUnread } from '../../../shared/rows-unread'
import type { PieceRow } from '../../../shared/task-contracts'
import { aWaitReads } from '../../../shared/questions'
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
import type { WorkCardReads } from './work-card-reads'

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
  stateOf: WorkCardReads['stateOf']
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

  withCurrentAgentState(message: RuntimeEventMessage): RuntimeEventMessage {
    if (this.deps.statesMoved === undefined || this.host.launches().closed) return message
    let known = this.host.stateSaid().get(message.sessionId)
    if (known === undefined || this.host.statesToAsk().has(message.sessionId)) {
      if (known?.state !== null) {
        known = { state: null }
        this.host.stateSaid().set(message.sessionId, known)
        this.host.setPublicationSeq(this.host.publicationSeq() + 1)
      }
      if (!this.host.statesToAsk().has(message.sessionId))
        this.host.stateMayHaveMoved(message.sessionId)
    }
    return {
      ...message,
      agentState: known?.state ?? null,
      published: { epoch: this.host.publicationEpoch(), seq: this.host.publicationSeq() },
    }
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

  theWorldMoved(what: RuntimeChangeMessage['what']): void {
    if (what !== 'starred-conversations' && what !== 'scheduled-work') {
      this.linkAnswers.invalidate()
      this.host.moveTheListing()
      this.host.moveThePersons()
    }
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

  theStateWasAskedFor(conversation: string): void {
    if (this.deps.statesMoved === undefined) return
    this.statesToAsk.add(conversation)
    this.askTheFlush()
  }

  stateMayHaveMoved(conversation: string): void {
    this.linkAnswers.invalidate()
    this.host.moveTheListing()
    this.host.moveThePersons()
    this.host.aServiceMayTakeItsNext(conversation)
    this.conversationIdle.countTheIdleMinutes(conversation)
    this.theStateWasAskedFor(conversation)
  }

  filesWereKept(piece: string, kept: readonly { readonly resource: string }[]): void {
    if (this.deps.statesMoved === undefined || kept.length === 0) return
    this.filesToSay.push({ piece, resources: kept.map((one) => one.resource) })
    this.askTheFlush()
  }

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

  itsNameMayHaveMoved(conversation: string): void {
    for (const [asker, owes] of this.waitsOnTheAnswerOf) {
      if (owes === conversation) this.host.stateMayHaveMoved(asker)
    }
    for (const [giver, holders] of this.waitsOnTheWorkOf) {
      if (holders.includes(conversation)) this.host.stateMayHaveMoved(giver)
    }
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
    if (type === 'request_routed' && event.parent !== undefined && event.to !== undefined) {
      if (this.routedTo !== null && event.to !== 'a-person') {
        const askers = this.routedTo.get(event.parent)
        if (askers === undefined) this.routedTo.set(event.parent, new Set([conversation]))
        else askers.add(conversation)
      }
      if (event.to !== 'a-person')
        this.host.theAnswersItOwesMoved(this.host.theOneInItsPlace(event.parent))
    }
    if (aWaitReads(type, event.state) || type === 'status') {
      for (const [answerer, askers] of this.owesTheAnswersOf) {
        if (askers.includes(conversation)) this.host.theAnswersItOwesMoved(answerer)
      }
    }
    if (MOVES_ITS_GIVERS_WAIT.has(type) && event.piece !== undefined)
      this.itsGiversWaitMayHaveMoved(event.piece)
    if (type === 'replaced_by' && event.replacedBy !== undefined) {
      this.host.refreshWorkerReadings(true)
      this.host.theWorkItGaveMoved(conversation)
      this.host.theWorkItGaveMoved(event.replacedBy)
      this.host.theAnswersItOwesMoved(conversation)
      this.host.theAnswersItOwesMoved(event.replacedBy)
    }
  }

  theAnswersItOwesMoved(conversation: string): void {
    this.owedAsLastRead.delete(conversation)
    this.host.stateMayHaveMoved(conversation)
  }

  itsGiversWaitMayHaveMoved(piece: string): void {
    try {
      const giver = this.deps.store.workById(piece)?.givenBy ?? null
      if (giver !== null) this.host.theWorkItGaveMoved(this.host.theOneInItsPlace(giver))
    } catch (error) {
      console.warn(`runtime host could not tell who gave ${piece}: ${errorMessage(error)}`)
    }
  }

  theWorkItGaveMoved(conversation: string): void {
    this.workOutAsLastRead.delete(conversation)
    this.host.stateMayHaveMoved(conversation)
  }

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

  workOutAsKept(read: WorkOutOf): WorkOutOf {
    return (id) => {
      const runs = this.slots.has(id)
      const workOut = (runs ? this.workOutAsLastRead.get(id) : undefined) ?? read(id)
      if (runs) this.workOutAsLastRead.set(id, workOut)
      return workOut
    }
  }

  owedAsKept(read: OwedBy): OwedBy {
    if (this.windowRoutingReads.active) return read
    return (id) => {
      const runs = this.slots.has(id)
      const owed = (runs ? this.owedAsLastRead.get(id) : undefined) ?? read(id)
      if (runs) this.owedAsLastRead.set(id, owed)
      return owed
    }
  }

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
