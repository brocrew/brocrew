import {
  type Caller,
  whoDidIt,
  aPersonIsAsking,
  aPersonTypedIt,
  everyAgentIn,
  mayControl,
  THE_APP_ITSELF,
} from '../conversation-caller'
import type { AgentMessageKind, WorkInterruptedEvent } from '../../../shared/task-contracts'
import type {
  FactsAQueueCarries,
  MessageNowOutcome,
  TheStopItsWordsAsked,
  InterruptOutcome,
} from '../message-records'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { HostedSession } from './hosted-session'
import type { QueuedMessage } from '../queued-message'
import { aPersonsOwn } from './whose-words'
import { lastWordsToReachIt } from './reconciliation-notices'
import { aStartAPersonMayStop, onItsWayOut, type SessionSlot } from './session-slot'
import { admitInterrupt } from '../interrupt-rails'
import { settledWithin } from './host-waits'
import {
  recordedServerLaunch,
  serverStopIsPending,
  worksWithoutATurnSince,
} from '../host-connections'
import type { PieceEndings } from './piece-endings'
import { RecordWriteFailed } from '../record-write'
import { REQUEST_IS_OPEN } from '../../../shared/questions'
import { rowsUnreadOnce, type RowsUnread } from '../../../shared/rows-unread'
import { type ExplicitStopNotice, stopTurn } from '../stop-turn'
import type { ActedBy } from '../../../shared/who-did-it'
import { describeConversation } from '../../../shared/conversation-address'
import { aReasonGiven, NO_REASON_GIVEN } from './deliveries'
import type {
  UserCommandEvent,
  MailboxKind,
  StopUnansweredEvent,
} from '../../../shared/conversation-events'
import type { CardReads } from './answer-reads'
import type { ItsLedger } from '../work-records'
import type { TurnOrigin } from '../turn-origin'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { QueueOutcome } from '../../../shared/runtime-ipc'
import type { StoppedOnAPerson } from '../agent-directory'
import type { RequestInterruptedEvent } from '../../../shared/question-contracts'
import type { SessionStore } from '../../db/session-store'
import type { ServiceStarts } from './service-starts'
import type { WorkCardReads } from './work-card-reads'

type StopAsksDeps = { readonly store: SessionStore }
/** Who asked for a stop, as its `work_interrupted` row and a `stop_unanswered` name them. */
type Whose = Pick<WorkInterruptedEvent, 'by' | 'agent' | 'agentProfile'>

/** What StopAsks reaches in RuntimeHost, each read only when called. */
interface StopAsksHost {
  slots(): ReadonlyMap<string, SessionSlot>
  startsInFlight(): ReadonlyMap<string, Promise<string>>
  close(sessionId: string, by: Caller): Promise<void>
  isAskedOfItsServer(sessionId: string): boolean
  whatItsLedgerHoldsForItsStart: PieceEndings['whatItsLedgerHoldsForItsStart']
  takeBackInItsRecord: PieceEndings['takeBackInItsRecord']
  writeAtOnce(sessionId: string, row: UserCommandEvent): void
  writeIntoItsLedger(sessionId: string, row: WorkInterruptedEvent | UserCommandEvent): void
  interruptWaitMs(): number
  cardReads(): CardReads
  isCurrentLife(session: HostedSession): boolean
  itIsAService(conversation: string): boolean
  itsNextPieceWaitsForTheStop(session: HostedSession, stop: Promise<void>): void
  mayInterrupt(sessionId: string): boolean
  oneLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => ItsLedger
  originOf(by: Caller): TurnOrigin | null
  publishOurs(
    session: HostedSession,
    event: StopUnansweredEvent | RequestInterruptedEvent | WorkInterruptedEvent | UserCommandEvent,
  ): void
  queueMessage(
    sessionId: string,
    text: string,
    by: Caller,
    attachments?: readonly HandedPath[],
    kind?: MailboxKind,
    facts?: FactsAQueueCarries,
    says?: AgentMessageKind,
    onRecipient?: (recipient: string) => void,
  ): Promise<QueueOutcome>
  sessionFor(sessionId: string, gate: (slot: SessionSlot) => void): HostedSession
  stateOf: WorkCardReads['stateOf']
  theOneInItsPlace(sessionId: string): string
  theReachOfACallersWords: ServiceStarts['theReachOfACallersWords']
  whatItIsStoppedOn(
    sessionId: string,
    ledger?: ItsLedger,
    permissionOnly?: boolean,
  ): StoppedOnAPerson | null
  whatStillRunsIn(sessionId: string): string[]
  whyItWaitsForItsSignIn(sessionId: string): string | null
  reopenWhatItsBackgroundWorkHolds(
    session: HostedSession,
    notice: ExplicitStopNotice | null,
  ): boolean
}

/** Asking a conversation's turn to stop: who asked, what it ends, and saying so when it doesn't. */
export class StopAsks {
  constructor(
    private readonly readDeps: () => StopAsksDeps,
    private readonly host: StopAsksHost,
  ) {}

  private get deps(): StopAsksDeps {
    return this.readDeps()
  }

  async messageAgentNow(
    sessionId: string,
    text: string,
    by: Caller,
    says: AgentMessageKind,
    facts: FactsAQueueCarries = {},
  ): Promise<MessageNowOutcome> {
    const delivery = await this.host.queueMessage(sessionId, text, by, [], 'work', facts, says)
    if (delivery.outcome === 'sent')
      return { ok: true, delivery, stop: 'not-needed', askedOf: null }
    const { stop } = await this.withWhatItsStopLeft({
      stop: this.stopForTheMessageHeldAs(delivery.messageId, by),
    })
    return {
      ok: true,
      delivery,
      stop: stop.stop,
      askedOf: stop.askedOf,
      ...(stop.ended === undefined ? {} : { ended: stop.ended }),
      ...(stop.stillRunning === undefined ? {} : { stillRunning: stop.stillRunning }),
      ...(stop.provider === undefined ? {} : { provider: stop.provider }),
    }
  }

  /** {@link stopTheTurnItWaitsBehind}, for the message held under this id, wherever it waits. */
  private stopForTheMessageHeldAs(messageId: string, by: Caller): TheStopItsWordsAsked {
    for (const { session } of this.host.slots().values()) {
      const waiting = session?.mailbox.find((held) => held.id === messageId)
      if (session !== null && waiting !== undefined) {
        if (this.host.theReachOfACallersWords(session.id, waiting) === 'unknown')
          return { stop: 'could-not-be-asked', askedOf: null }
        if (this.reopenedForAnAgent(session, by, 'its-words')) {
          return { stop: 'not-needed', askedOf: null }
        }
        return this.stopTheTurnItWaitsBehind(session, waiting, by)
      }
    }
    return { stop: 'not-needed', askedOf: null }
  }

  private stopForAnAnswer(asker: string, messageId: string, by: Caller): TheStopItsWordsAsked {
    try {
      if (!this.host.mayInterrupt(asker)) return { stop: 'could-not-be-asked', askedOf: null }
    } catch (error) {
      console.warn(`runtime host could not tell who may stop ${asker}: ${errorMessage(error)}`)
      return { stop: 'could-not-be-asked', askedOf: null }
    }
    if (this.aPersonsTurnHolds(messageId)) {
      return { stop: 'a-person-started-its-turn', askedOf: null }
    }
    return this.stopForTheMessageHeldAs(messageId, by)
  }

  private aPersonsTurnHolds(messageId: string): boolean {
    for (const { session } of this.host.slots().values()) {
      if (session === null || !session.mailbox.some((held) => held.id === messageId)) continue
      if (!session.itsTurnIs.aPersons) return false
      const status = session.handle.status()
      return status === 'working' || status === 'waiting_permission' || session.turnOpened
    }
    return false
  }

  /**
   * Whether the message held under this id waits behind a turn that runs — not one a flush is about
   * to start with it, and not words already being handed over.
   */
  heldBehindATurn(messageId: string): boolean {
    for (const { session } of this.host.slots().values()) {
      const waiting = session?.mailbox.find((held) => held.id === messageId)
      if (session === null || waiting === undefined) continue
      if (session.handingOver.includes(waiting)) return false
      return this.aTurnRunsIn(session)
    }
    return false
  }

  /** Whether a turn runs in it now: its provider is busy, or a turn of ours is open. */
  aTurnRunsIn(session: HostedSession): boolean {
    const status = session.handle.status()
    if (status === 'ended' || status === 'errored') return false
    return status !== 'idle' || session.turnOpened
  }

  theStopForAHeldAnswer(
    asker: string,
    /** `null` while the words are still on their way to being held. */
    messageId: string | null,
    stopAs: Caller | null,
  ): { readonly stop: TheStopItsWordsAsked | null; readonly held: boolean } {
    const held = messageId !== null && this.heldBehindATurn(messageId)
    if (stopAs === null) return { stop: null, held }
    if (messageId === null || !held || this.host.whyItWaitsForItsSignIn(asker) !== null) {
      return { stop: { stop: 'not-needed', askedOf: null }, held }
    }
    return { stop: this.stopForAnAnswer(asker, messageId, stopAs), held }
  }

  stopTheTurnItWaitsBehind(
    session: HostedSession,
    waiting: QueuedMessage,
    by: Caller,
    personEndingMayStop = false,
  ): TheStopItsWordsAsked {
    const nothingToStop = { stop: 'not-needed', askedOf: null } as const
    const couldNot = { stop: 'could-not-be-asked', askedOf: null } as const
    const slot = this.host.slots().get(session.id)
    if (slot === undefined || onItsWayOut(slot)) return nothingToStop
    const status = session.handle.status()
    if (status === 'ended' || status === 'errored') return nothingToStop
    if (status === 'idle' && !session.turnOpened) return nothingToStop
    if (session.handingOver.includes(waiting)) return nothingToStop
    if (session.holdingQueue > 0) return { stop: 'a-person-is-replacing-its-turn', askedOf: null }
    if (session.stopStillAsked !== null && status !== 'waiting_permission') {
      return { stop: 'already-asked', askedOf: null }
    }
    try {
      if (
        !(personEndingMayStop && whoDidIt(by).who === 'a-person') &&
        admitInterrupt(
          session.id,
          status,
          status === 'waiting_permission' && this.stopWaitsForAgent(session.id),
        ) !== null
      ) {
        return { stop: 'a-person-is-being-asked', askedOf: null }
      }
    } catch (error) {
      console.warn(
        `runtime session ${session.id}: whose answer it waits on could not be read: ${errorMessage(error)}`,
      )
      return couldNot
    }
    waiting.interrupting = { askedBy: this.host.originOf(by) }
    const ending = this.whatTheStopOfItsTurnEnds(session, this.host.interruptWaitMs())
    let stopRequest: Promise<void>
    try {
      stopRequest = this.askTheWorkToStop(session, by)
    } catch (error) {
      delete waiting.interrupting
      console.warn(
        `runtime session ${session.id} could not be asked to make way: ${errorMessage(error)}`,
      )
      return couldNot
    }
    stopRequest.catch((error: unknown) => {
      delete waiting.interrupting
      console.warn(
        `runtime session ${session.id} could not be asked to make way: ${errorMessage(error)}`,
      )
    })
    try {
      this.sayWhenTheStopGoesUnanswered(session, stopRequest, by)
    } catch (error) {
      console.warn(`runtime session ${session.id}: its stop is not watched: ${errorMessage(error)}`)
    }
    return { stop: 'asked', askedOf: null, stopped: session.id, provider: session.provider, ending }
  }

  async withWhatItsStopLeft<T extends { readonly stop: TheStopItsWordsAsked | null }>(
    asked: T,
  ): Promise<T> {
    if (asked.stop === null) return asked
    const { ending, stopped, ...said } = asked.stop
    const ended = ending === undefined ? undefined : await ending
    if (ended === undefined || stopped === undefined) return { ...asked, stop: said }
    return { ...asked, stop: { ...said, ended, stillRunning: this.host.whatStillRunsIn(stopped) } }
  }

  async interrupt(sessionId: string, by: Caller): Promise<void> {
    // A person's Stop while it starts stops the start, as a window's Stop stops a launch it made:
    // closed before any provider runs it, so words kept for the start wait for the next one.
    const inFlight = this.host.startsInFlight().has(sessionId)
    if (aPersonIsAsking(by) && aStartAPersonMayStop(this.host.slots().get(sessionId), inFlight)) {
      this.noteUserCommand(sessionId, 'closed', by)
      await this.host.close(sessionId, THE_APP_ITSELF)
      return
    }
    if (aPersonIsAsking(by) && this.stopWhileItsServerIsAway(sessionId, by)) return
    const session = this.host.sessionFor(sessionId, () => {})
    const reason =
      whoDidIt(by).who === 'an-agent' && this.aTurnRunsIn(session) ? NO_REASON_GIVEN : undefined
    await this.interruptLiveSession(session, by, '', reason)
  }

  /**
   * After a restart nothing here runs a conversation until its server is met again. A person's Stop
   * takes back what they have waiting there, and is recorded for the open turn, which is asked to
   * stop once the server is back.
   */
  private stopWhileItsServerIsAway(sessionId: string, by: Caller): boolean {
    if (!this.onlyItsServerMayRunIt(sessionId)) return false
    for (const waiting of this.host.whatItsLedgerHoldsForItsStart(sessionId)) {
      if (aPersonsOwn(waiting)) this.host.takeBackInItsRecord(sessionId, waiting)
    }
    this.stopOnceItsServerIsBack(sessionId, by)
    return true
  }

  /**
   * Records the stop alone. Stop now and Emergency stop leave what waits there: everything is paused
   * then, and it goes in after Resume.
   */
  stopOnceItsServerIsBack(sessionId: string, by: Caller): void {
    if (!this.onlyItsServerMayRunIt(sessionId)) return
    const ask = this.theAsk(by)
    if (
      ask !== null &&
      (this.deps.store.theOpenTurn(sessionId) !== null ||
        worksWithoutATurnSince(this.deps.store, sessionId) !== null)
    ) {
      const pending = serverStopIsPending(this.deps.store, sessionId)
      if (pending && !this.stopsItAloneNow(sessionId, by)) return
      // As a Stop writes in one that runs: it means every command the turn started.
      this.host.writeIntoItsLedger(sessionId, {
        type: 'user_command',
        command: 'interrupted',
        ...everyAgentIn(by),
      })
      this.host.writeIntoItsLedger(sessionId, pending ? { ...ask, joinedPendingStop: true } : ask)
    }
  }

  /**
   * Whether joining the pending stop also needs to record a new individual Stop. An agent’s stop,
   * Stop and send and a workspace stop leave words for Resume. An earlier individual Stop also
   * leaves words that came after it. The provider still gets only one interrupt.
   */
  private stopsItAloneNow(sessionId: string, by: Caller): boolean {
    if (whoDidIt(by).who !== 'a-person' || everyAgentIn(by).everyAgent) return false
    const { store } = this.deps
    const pending = store.newestOfType?.(sessionId, 'work_interrupted')
    if (pending?.event.type !== 'work_interrupted') return false
    const individual = store.lastAskToStop(sessionId, undefined, 'of-it-alone')
    return (
      individual?.by !== 'a-person' ||
      individual.ordinal !== pending.ordinal ||
      lastWordsToReachIt(store, sessionId) > pending.ordinal ||
      store.messagesWaitingIn(sessionId).some(({ ordinal }) => ordinal > pending.ordinal)
    )
  }

  private onlyItsServerMayRunIt(sessionId: string): boolean {
    const slot = this.host.slots().get(sessionId)
    const nothingRunsIt =
      slot === undefined || (slot.session === null && this.host.isAskedOfItsServer(sessionId))
    return nothingRunsIt && recordedServerLaunch(this.deps.store, sessionId) !== undefined
  }

  async interruptLiveSession(
    session: HostedSession,
    by: Caller,
    refusalPrefix = '',
    reason?: string,
  ): Promise<void> {
    const refusal = this.nonPersonStopRefusal(session, by)
    if (refusal !== null) throw new Error(refusalPrefix + refusal.reason)
    // The server link is down: the ask is recorded, so the header says Stop requested, and Check
    // again sends it once the conversation is reattached. A second press joins the first.
    if (session.liveness.current.state === 'disconnected') {
      const pending = serverStopIsPending(this.deps.store, session.id)
      if (!pending || this.stopsItAloneNow(session.id, by))
        this.recordTheAsk(session, by, reason, pending)
      return
    }
    const stillAsked = session.stopStillAsked
    if (stillAsked !== null && session.handle.status() !== 'waiting_permission') {
      if (this.stopsItAloneNow(session.id, by)) this.recordTheAsk(session, by, reason, true)
      session.handle.endEverythingTheTurnStarted?.()
      await settledWithin(stillAsked, this.host.interruptWaitMs())
      return
    }
    const stopping = this.askTheWorkToStop(session, by, reason)
    this.followTheStop(session, stopping, this.whoseAsk(by), true)
    if (await settledWithin(stopping, this.host.interruptWaitMs())) await stopping
  }

  /**
   * Once Check again has reattached a server conversation, sends again the stop its open turn
   * records, as it was asked, while that turn is still working on the server. The ledger, not this
   * process, remembers the ask, so it survives a quit. Only a stop the open turn's own newest ask
   * names is sent: a cancelled card is not replayed as one.
   */
  sendTheStopStillOwed(session: HostedSession, stillWorking: boolean): void {
    if (!stillWorking || !session.serverStopRequested) return
    const store = this.deps.store
    const isMeantForThis =
      store.theOpenTurn(session.id) === null
        ? serverStopIsPending(store, session.id)
        : store.lastAskToStop(session.id, undefined, 'work_interrupted')?.turn ===
          'a-turn-that-is-running-now'
    if (!isMeantForThis) return
    const row = store.newestOfType?.(session.id, 'work_interrupted')
    if (row?.event.type !== 'work_interrupted') return
    const { by, agent, agentProfile, reason } = row.event
    const whose = {
      ...(agentProfile === undefined ? {} : { agentProfile }),
      by,
      ...(agent === undefined ? {} : { agent }),
    }
    // A window's Stop writes its `interrupted` breadcrumb on the row just before the ask, and an
    // agent's interrupt_agent gives a reason: those end every command the turn started. Stop and
    // send and an agent's make-way did not, and their replay does not either.
    const crumb = store.newestOfType?.(session.id, 'user_command', row.ordinal, row.ordinal - 1)
    const explicit =
      reason !== undefined ||
      (crumb?.event.type === 'user_command' && crumb.event.command === 'interrupted')
    this.followTheStop(session, this.sendTheStop(session), whose, explicit)
  }

  private followTheStop(
    session: HostedSession,
    stopping: Promise<void>,
    whose: Whose | null,
    explicit: boolean,
  ): void {
    if (explicit) session.handle.endEverythingTheTurnStarted?.()
    this.watchTheStop(session, stopping, whose)
    stopping.catch((error: unknown) => {
      console.warn(`runtime session ${session.id} failed to interrupt: ${errorMessage(error)}`)
    })
  }

  sayWhenTheStopGoesUnanswered(session: HostedSession, stopping: Promise<void>, by: Caller): void {
    this.watchTheStop(session, stopping, this.whoseAsk(by))
  }

  /** Whose ask a stop is, as the ask's own row names it; `null` for the app's own stop. */
  private whoseAsk(by: Caller): Whose | null {
    const asker = whoDidIt(by)
    if (asker.who === 'the-app-itself') return null
    return {
      ...this.theIdentityThatAsked(asker),
      by: asker.who,
      ...(asker.who === 'an-agent' ? { agent: asker.agent } : {}),
    }
  }

  private watchTheStop(session: HostedSession, stopping: Promise<void>, whose: Whose | null): void {
    // ⛔ At a service, its next piece waits for this stop
    // ({@link RuntimeHost.itsNextPieceWaitsForTheStop}).
    this.host.itsNextPieceWaitsForTheStop(session, stopping)
    if (whose === null) return
    session.stopStillAsked = stopping
    const answered = (): void => {
      if (session.stopStillAsked === stopping) session.stopStillAsked = null
    }
    // Chain this first so the field is cleared before the check below reads it.
    stopping.then(answered, answered)
    void settledWithin(stopping, this.host.interruptWaitMs())
      .then(() => {
        if (session.stopStillAsked !== stopping || !this.host.isCurrentLife(session)) return
        this.host.publishOurs(session, {
          type: 'stop_unanswered',
          waitedMs: this.host.interruptWaitMs(),
          ...whose,
        })
      })
      .catch((error: unknown) => {
        if (error instanceof RecordWriteFailed) return
        console.warn(
          `runtime host could not report ${session.id}'s unanswered stop: ${errorMessage(error)}`,
        )
      })
  }

  askTheWorkToStop(session: HostedSession, by: Caller, reason?: string): Promise<void> {
    const raised = this.deps.store.questionsRaisedIn(session.id)
    this.recordTheAsk(session, by, reason)
    for (const request of this.deps.store.routedRequestsOf(session.id)) {
      if (!REQUEST_IS_OPEN[request.state] || raised.get(request.requestId)?.raisedBy === 'this-app')
        continue
      this.host.publishOurs(session, { type: 'request_interrupted', requestId: request.requestId })
    }
    return this.sendTheStop(session)
  }

  private sendTheStop(session: HostedSession): Promise<void> {
    return session.handle.interrupt()
  }

  private stopWaitsForAgent(conversation: string): boolean {
    const { routings, raised } = this.host.oneLedgerReadPerAnswer(rowsUnreadOnce())(conversation)
    const pending = routings.filter(
      (one) => REQUEST_IS_OPEN[one.state] && raised.get(one.requestId)?.raisedBy !== 'this-app',
    )
    return (
      pending.length > 0 &&
      pending.every((one) => one.went.to !== 'a-person' && one.parent !== null)
    )
  }

  nonPersonStopRefusal(session: HostedSession, by: Caller) {
    if (whoDidIt(by).who === 'a-person' || session.handle.status() !== 'waiting_permission') {
      return null
    }
    return admitInterrupt(session.id, 'waiting_permission', this.stopWaitsForAgent(session.id))
  }

  /**
   * ⛔ **Write down that somebody asked this conversation's work to stop** — one function, so every
   * door that stops a turn records it the same way.
   *
   * ⚑ **Published as well as recorded**, unlike `394`'s routing: an interruption is something a
   * window is watching for, and a row a live surface never sees is a row the Events tab shows only
   * after a reopen.
   *
   * 🔴 **Since `397` it is the row that NAMES THE ACTOR beside an ending it does not itself carry.**
   * {@link askTheWorkToStop} writes this and then one {@link RequestInterruptedEvent} per open
   * request, at the next ordinals, so *what happened* and *who did it* are neighbouring rows. ⛔ **It
   * is deliberately not folded as the ending itself**: a stop's questions are `abandoned` — see
   * {@link RequestState.interrupted} for why a reader must be able to tell those two apart.
   *
   * ## 🔴 501 · the actor is {@link whoDidIt}'s, and it used to be spelled again here
   *
   * ⛔ **This function wrote `speaking === null ? 'a-person' : 'an-agent'` until `501`** — a
   * NEGATIVE test, which put every caller that is neither a window nor a conversation on the
   * person's side of the line. ⚠️ {@link whoDidIt}'s own docblock has named this line as the
   * defect since `477`, which deferred the repair on one ground — *"a two-member vocabulary has
   * nowhere honest to put one"* — and `494` ended that by deriving `WhoStoppedIt`.
   *
   * ## ⚠️ {@link THE_APP_ITSELF} writes NO ROW, and that is a refusal rather than a missing word
   *
   * ⛔ **The app does not ASK.** `395` gave the argument when it drafted a `this-app` member and
   * removed it, and `WhoStoppedIt` carries it now: *the app never asks a turn to stop as an act
   * of its own — it closes a conversation because a person or an agent said to.* ⚑ So the reading is
   * `it-was-stopped` with `StopReading.who` `null` — *it was stopped, and this ledger does not say
   * by whom* — which is what a teardown has always read as. 🔴 **A false actor in a durable
   * record is worse than an absent one** (HO-037 §3).
   *
   * ⚠️ **The same opening `mayAnswerAsAHuman` has one producer over**, and it is what lets
   * `WhoStoppedIt` exclude the word rather than merely decline to use it.
   *
   * ⛔ **Reachable, and not a dead branch.** `mayCommand` admits the app unconditionally — a
   * gate that refused it would have taken the quit path down with it. ⚑ Until `501` that caller was
   * written down as a person.
   */
  private theAsk(by: Caller, reason?: string): WorkInterruptedEvent | null {
    const actor = whoDidIt(by)
    if (actor.who === 'the-app-itself') return null
    return {
      type: 'work_interrupted',
      by: actor.who,
      ...(actor.who === 'an-agent' ? { agent: actor.agent } : {}),
      ...(reason === undefined ? {} : { reason }),
      ...this.theIdentityThatAsked(actor),
      ...everyAgentIn(by),
    }
  }

  private recordTheAsk(
    session: HostedSession,
    by: Caller,
    reason?: string,
    joinedPendingStop = false,
  ): void {
    const ask = this.theAsk(by, reason)
    if (ask === null) return
    this.host.publishOurs(session, joinedPendingStop ? { ...ask, joinedPendingStop: true } : ask)
    const actor = whoDidIt(by)
    if (actor.who === 'an-agent' && reason !== undefined) {
      session.explicitStopNotice = { asker: actor.agent, reason, interrupted: null }
    }
  }

  explicitNoticeFromItsLastTurn(id: string): ExplicitStopNotice | null {
    try {
      const last = this.deps.store.lastEndedTurn(id)
      if (last === null || last.since !== 'nothing-has-started-since') return null
      const ask = this.deps.store.lastExplicitStopRequest(id)
      if (ask === null) return null
      return {
        ...ask,
        interrupted: last.how === 'it-was-stopped' || last.how === 'it-was-stopped-and-it-faulted',
      }
    } catch (error) {
      console.warn(
        `runtime host could not read the reason for ${id}'s last stop: ${errorMessage(error)}`,
      )
      return null
    }
  }

  private theIdentityThatAsked(actor: ActedBy): { agentProfile?: string } {
    if (actor.who !== 'an-agent') return {}
    const itsIdentity = this.deps.store.identityOf(actor.agent)
    return itsIdentity === null ? {} : { agentProfile: itsIdentity.profileSlug }
  }

  async interruptAgent(id: string, by: Caller, reason?: string): Promise<InterruptOutcome> {
    const outcome = await stopTurn(
      { conversation: id, caller: by, reason },
      {
        waitMs: this.host.interruptWaitMs(),
        currentConversation: (conversation) => this.host.theOneInItsPlace(conversation),
        findSlot: (conversation) => {
          const slot = this.host.slots().get(conversation)
          return slot === undefined
            ? undefined
            : { session: slot.session, closing: onItsWayOut(slot) }
        },
        isRecorded: (conversation) => this.deps.store.recordedOne(conversation) !== null,
        waitsForAgent: (conversation) => this.stopWaitsForAgent(conversation),
        pendingApproval: (conversation) =>
          this.host.whatItIsStoppedOn(conversation, undefined, true)?.asks ?? null,
        conversationLine: (conversation) =>
          describeConversation(this.deps.store, conversation, this.host.itIsAService(conversation))
            .line,
        waitForEnding: (session) =>
          this.whatTheStopOfItsTurnEnds(session, this.host.interruptWaitMs()),
        askToStop: (session, caller, why) =>
          this.askTheWorkToStop(session, caller, aReasonGiven(why) ?? NO_REASON_GIVEN),
        reportUnanswered: (session, requested, caller) => {
          this.sayWhenTheStopGoesUnanswered(session, requested, caller)
          void requested.catch((error: unknown) => {
            console.warn(
              `runtime session ${session.id} failed to interrupt: ${errorMessage(error)}`,
            )
          })
        },
        waitUntilSettled: settledWithin,
        stateOf: (conversation) =>
          this.host.stateOf(conversation, this.host.cardReads(), rowsUnreadOnce()),
        stillRunningIn: (conversation) => this.host.whatStillRunsIn(conversation),
      },
    )
    if (!outcome.ok || outcome.asked) return outcome
    const session = this.host.slots().get(outcome.agent)?.session
    return session != null && this.reopenedForAnAgent(session, by, { reason })
      ? { ...outcome, reopening: true }
      : outcome
  }

  private reopenedForAnAgent(
    session: HostedSession,
    by: Caller,
    why: { readonly reason?: string } | 'its-words',
  ): boolean {
    const actor = whoDidIt(by)
    if (actor.who !== 'an-agent') return false
    const reason = why === 'its-words' ? undefined : why.reason
    const notice: ExplicitStopNotice | null =
      why === 'its-words'
        ? null
        : { asker: actor.agent, reason: aReasonGiven(reason) ?? NO_REASON_GIVEN, interrupted: true }
    if (!this.host.reopenWhatItsBackgroundWorkHolds(session, notice)) return false
    this.recordTheAsk(session, by, reason)
    return true
  }

  private whatTheStopOfItsTurnEnds(
    session: HostedSession,
    withinMs: number,
  ): Promise<readonly string[] | undefined> {
    const status = session.handle.status()
    if (status !== 'working' && status !== 'waiting_permission') return Promise.resolve(undefined)
    return new Promise((resolve) => {
      const itEnded = (ended: readonly string[]): void => {
        clearTimeout(timer)
        resolve(ended)
      }
      const timer = setTimeout(() => {
        const at = session.whenATurnEnds.indexOf(itEnded)
        if (at >= 0) session.whenATurnEnds.splice(at, 1)
        resolve(undefined)
      }, withinMs)
      session.whenATurnEnds.push(itEnded)
    })
  }

  async stopBackgroundWork(sessionId: string, id: string, _by: Caller): Promise<boolean> {
    void _by
    const { handle } = this.host.sessionFor(sessionId, () => {})
    if (handle.stopBackgroundWork === undefined) return false
    return await handle.stopBackgroundWork(id)
  }

  noteUserCommand(
    sessionId: string,
    command: UserCommandEvent['command'],
    by: Caller,
    target?: string,
  ): void {
    const slot = this.host.slots().get(sessionId)
    if (slot && !aPersonTypedIt(by) && !mayControl(slot, by)) return
    const session = slot?.session
    if (!session) {
      if (command === 'closed' && aPersonIsAsking(by))
        this.noteClosedWhereNothingRuns(sessionId, by)
      return
    }
    this.host.publishOurs(session, {
      type: 'user_command',
      command,
      ...(target ? { target } : {}),
      ...everyAgentIn(by),
    })
  }

  /**
   * Written as it is pressed: a start that a person ends never has a session to write it to, and
   * the next launch must not take what waits there for words still due.
   */
  private noteClosedWhereNothingRuns(sessionId: string, by: Caller): void {
    if (this.onlyItsServerMayRunIt(sessionId)) return
    if (this.deps.store.recordedOne(sessionId) === null) return
    this.host.writeAtOnce(sessionId, {
      type: 'user_command',
      command: 'closed',
      ...everyAgentIn(by),
    })
  }
}
