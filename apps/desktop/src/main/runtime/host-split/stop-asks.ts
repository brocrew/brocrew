import {
  type Caller,
  whoDidIt,
  aPersonIsAsking,
  aPersonTypedIt,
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
import { aStartAPersonMayStop, onItsWayOut, type SessionSlot } from './session-slot'
import { admitInterrupt } from '../interrupt-rails'
import { settledWithin } from './host-waits'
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

  private get slots(): ReadonlyMap<string, SessionSlot> {
    return this.host.slots()
  }

  private get interruptWaitMs(): number {
    return this.host.interruptWaitMs()
  }

  /**
   * A message the sender wants read now: it is held like any other, and the turn it waits behind is
   * asked to stop, so it goes out as that turn ends.
   *
   * ⚠️ **The message is held first and the stop asked second, never the other way**: a stop with
   * nothing held leaves the conversation idle with nothing to read.
   */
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
    for (const { session } of this.slots.values()) {
      const waiting = session?.mailbox.find((held) => held.id === messageId)
      if (session !== null && waiting !== undefined) {
        if (this.host.theReachOfACallersWords(session.id, waiting) === 'unknown')
          return { stop: 'could-not-be-asked', askedOf: null }
        // ⚑ Held for its moved sign-in with only its background work in the way: the reopen goes
        // ahead now, as for interrupt_agent; the words go in with their sender's line.
        if (this.reopenedForAnAgent(session, by, 'its-words')) {
          return { stop: 'not-needed', askedOf: null }
        }
        return this.stopTheTurnItWaitsBehind(session, waiting, by)
      }
    }
    return { stop: 'not-needed', askedOf: null }
  }

  /**
   * An answer held behind a running turn, whose answerer did not say to let that turn finish: the
   * turn is asked to stop, as `message_agent` with interrupt asks it, when a person's own words did
   * not open that turn.
   * ⛔ It never throws: the answer is held either way.
   */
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

  /**
   * Whether the message held under this id waits behind a turn a person's own words opened, as the
   * words handed over for that turn say ({@link HostedSession.itsTurnIs}): a send refused while it
   * runs, or a turn's row that lands late, leaves it the person's, and a turn its provider begins by
   * itself after theirs is read as theirs.
   */
  private aPersonsTurnHolds(messageId: string): boolean {
    for (const { session } of this.slots.values()) {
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
    for (const { session } of this.slots.values()) {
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

  /**
   * ⚑ **An answer held under this id**: whether it waits behind the asker's running turn, and what
   * became of the stop its answerer asked for — none for words held for a reopen on the current
   * sign-in, which wait for that ({@link RuntimeHost.whyItWaitsForItsSignIn}).
   */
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

  /**
   * ⛔ **Never `handle.interrupt()` here**: {@link askTheWorkToStop} records who asked. The turn is
   * stopped on the rails {@link interruptAgent} stops it on, so a card that waits for an answer is
   * never answered for whoever was asked; and the questions it asked stay open.
   *
   * ⚠️ **The ask is not waited for, and this never throws**: the message is already held, and goes
   * out as the turn ends.
   */
  stopTheTurnItWaitsBehind(
    session: HostedSession,
    waiting: QueuedMessage,
    by: Caller,
    personEndingMayStop = false,
  ): TheStopItsWordsAsked {
    const nothingToStop = { stop: 'not-needed', askedOf: null } as const
    const couldNot = { stop: 'could-not-be-asked', askedOf: null } as const
    const slot = this.slots.get(session.id)
    if (slot === undefined || onItsWayOut(slot)) return nothingToStop
    const status = session.handle.status()
    if (status === 'ended' || status === 'errored') return nothingToStop
    // ⚑ No turn runs: one a flush is starting carries this message, or goes before it.
    if (status === 'idle' && !session.turnOpened) return nothingToStop
    if (session.handingOver.includes(waiting)) return nothingToStop
    if (session.holdingQueue > 0) return { stop: 'a-person-is-replacing-its-turn', askedOf: null }
    // ⚑ A stop asked and not answered yet is not asked again, as a second Stop joins the first.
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
    // ⚑ Who asked, so the line in front of the words names them — an answerer as its sender line would.
    waiting.interrupting = { askedBy: this.host.originOf(by) }
    // ⚑ **F084** — what the stop ends, for the receipt ({@link withWhatItsStopLeft}); asked first.
    const ending = this.whatTheStopOfItsTurnEnds(session, this.interruptWaitMs)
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

  /**
   * ⚑ **F084 · a stop asked for words, with what it left** — once the stopped turn has ended, within
   * the bound {@link interruptAgent} waits: the commands its stop ended, and what still runs in the
   * background, for the receipt to name. ⚑ Neither when no stop was asked, or the turn did not end in
   * time; and the wait itself never leaves here.
   */
  async withWhatItsStopLeft<T extends { readonly stop: TheStopItsWordsAsked | null }>(
    asked: T,
  ): Promise<T> {
    if (asked.stop === null) return asked
    const { ending, stopped, ...said } = asked.stop
    const ended = ending === undefined ? undefined : await ending
    if (ended === undefined || stopped === undefined) return { ...asked, stop: said }
    return { ...asked, stop: { ...said, ended, stillRunning: this.host.whatStillRunsIn(stopped) } }
  }

  /**
   * 🔴 **Stop what a conversation is doing** — the person's door, and the one place the ask is
   * recorded (395).
   *
   * ⛔ **The row goes in BEFORE the provider is asked, and that is not tidiness.** `ipc.ts` already
   * writes its own breadcrumb ahead of this call and argues the ordering — the turn closes on
   * microtasks that land before the await resumes — and the same argument is stronger here: a row
   * written afterwards would be attributed to no turn, and on Codex it might never be written at
   * all, because {@link SessionHandle.interrupt} there awaits the ANSWER to its `turn/interrupt`
   * request, unbounded — an answer a wedged app-server may never send (709 corrected *"a provider
   * terminal"*).
   *
   * 🔴 **720 · `709` F-6 — and the WAIT is bounded here too**, as {@link interruptAgent}'s is and,
   * since `709`, interrupt-and-send's. ⛔ It was awaited whole, so a Codex that never answered
   * `turn/interrupt` held this IPC for good — and with it the window's `record.busy`, which disables
   * the plan's go-ahead and the Reopen buttons with nothing saying why (rule 8.4). ⚑ `settledWithin`
   * releases the WAITER, not the work: the ask stays in flight, and whatever Codex does with it later
   * still ends the turn in its own word (R43). ⚠️ **One difference from `interruptAgent`, on
   * purpose**: a refusal that comes INSIDE the wait still reaches the caller — a person's door has a
   * window to put the reason on (`noteFailure`), where a model's tool call has an answer to give
   * instead. A refusal after the wait is logged, never unhandled. ⚑ Claude's own `interrupt()`
   * bounds its ack at the same two seconds and ends the turn itself (074), so there this changes
   * nothing a person sees.
   *
   * ⚠️ **{@link noteUserCommand} is NOT this**, and the two are not a duplicate. That one records
   * *which control a person pressed*, is gated on `mayControl`, and is silent for every caller
   * without a surface; this one records *the work was asked to stop, and by whom*, for every caller.
   * ⚑ A person's Stop writes both, which is asserted by name so they cannot drift — ⚠️ **except a
   * press that JOINS an ask still unanswered** (`723`, R83), which writes only the breadcrumb.
   */
  async interrupt(sessionId: string, by: Caller): Promise<void> {
    // A person's Stop while it starts stops the start, as a window's Stop stops a launch it made:
    // closed before any provider runs it, so words kept for the start wait for the next one.
    const inFlight = this.host.startsInFlight().has(sessionId)
    if (aPersonIsAsking(by) && aStartAPersonMayStop(this.slots.get(sessionId), inFlight)) {
      await this.host.close(sessionId, THE_APP_ITSELF)
      return
    }
    const session = this.host.sessionFor(sessionId, () => {})
    await this.interruptLiveSession(session, by)
  }

  async interruptLiveSession(
    session: HostedSession,
    by: Caller,
    refusalPrefix = '',
  ): Promise<void> {
    const refusal = this.nonPersonStopRefusal(session, by)
    if (refusal !== null) throw new Error(refusalPrefix + refusal.reason)
    // The server link is down: the ask is recorded, so the header says Stop requested, and Check
    // again sends it once the conversation is reattached. A second press joins the first.
    if (session.liveness.current.state === 'disconnected') {
      if (!session.serverStopRequested) this.recordTheAsk(session, by)
      return
    }
    // 🔴 **723 · R83 — a second press joins the first ask**: *"a second press does not queue a second
    // ask behind the first."* ⛔ **Measured on `main`** (`a-stop-codex-does-not-answer-is-said`):
    // each press sent Codex another `turn/interrupt` behind the one it had not answered, and wrote
    // another ask into the ledger. ⚑ **The host asks and records nothing new** — the ask a Stop, an
    // interrupt-and-send or an `interrupt_agent` made still stands, and the conversation says it is
    // unanswered once its bound passes — and the press WAITS on that ask as the first did, so the
    // window's `busy` is not lowered under it (review). ⚠️ The press itself is still recorded: `ipc.ts`
    // writes its `user_command` breadcrumb before this call, so a joined press is a breadcrumb with no
    // ask beside it — which is how a surface can tell one.
    // ⛔ **Except while a card is up** (review): the turn raised a request after the ask, so Codex is
    // answering, and the press is what settles that card (`askTheWorkToStop` → `settleRequests`) — a
    // new ask, as on `main`.
    const stillAsked = session.stopStillAsked
    if (stillAsked !== null && session.handle.status() !== 'waiting_permission') {
      // ⚑ **F084 · a person's Stop is an explicit one**, and it widens an ask that only made way for
      // words: every command the stopped turn started ends.
      session.handle.endEverythingTheTurnStarted?.()
      await settledWithin(stillAsked, this.interruptWaitMs)
      return
    }
    const stopping = this.askTheWorkToStop(session, by)
    this.followTheStop(session, stopping, this.whoseAsk(by), true)
    if (await settledWithin(stopping, this.interruptWaitMs)) await stopping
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
    if (
      store.lastAskToStop(session.id, undefined, 'work_interrupted')?.turn !==
      'a-turn-that-is-running-now'
    )
      return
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
    // ⚑ **F084 · an explicit stop** — at once, while the stop's own pass is still on its way.
    if (explicit) session.handle.endEverythingTheTurnStarted?.()
    this.watchTheStop(session, stopping, whose)
    stopping.catch((error: unknown) => {
      console.warn(`runtime session ${session.id} failed to interrupt: ${errorMessage(error)}`)
    })
  }

  /**
   * 🔴 **723 · R83 — a Stop the provider does not answer is SAID** (`720` F-F).
   *
   * ⛔ **What `720` left**: F-6 released the person's wait after {@link interruptWaitMs}, and then
   * nothing — the turn stayed `working`, the ledger held the ask and no answer, and a person who
   * pressed Stop could not tell a provider that had not answered from one that was still stopping.
   * ⚑ **Now**: when the bound passes with the ask unanswered AND its turn still running, the
   * conversation gets {@link StopUnansweredEvent}, once — the fact, for the surface to say in words
   * (*"Codex has not answered the stop"* — the frontend's drawing).
   *
   * ⚠️ **Its own wait, on the same bound as the door's**, rather than a branch on the door's
   * `settledWithin`: that line is the door's patience (`720`'s), and this is a fact about the
   * conversation that must not depend on a caller still waiting. ⚑ Created first, so it resolves
   * first, and the row is on the wire before the person's IPC returns.
   *
   * ⛔ **Not said when the turn ended first**, in any word — a Codex that ends the turn and never
   * answers the request (`never-but-ends`) has stopped it, and saying otherwise would be false —
   * **nor when the ask is answered**: Claude's own `interrupt()` bounds its ack at the same two
   * seconds and forces the ending itself (074), so on Claude this never fires.
   */
  sayWhenTheStopGoesUnanswered(session: HostedSession, stopping: Promise<void>, by: Caller): void {
    this.watchTheStop(session, stopping, this.whoseAsk(by))
  }

  /** Whose ask a stop is, as the ask's own row names it; `null` for the app's own stop. */
  private whoseAsk(by: Caller): Whose | null {
    // ⛔ **The app's own stop is not an ask** (`recordTheAsk` writes none), so nothing is said of it.
    // ⚠️ **Its own names, not `recordTheAsk`'s** — the same two lines, byte for byte, made five rows
    // of `395` and `501` ambiguous (`copying-a-loop-copies-its-mutation-anchor`).
    const asker = whoDidIt(by)
    if (asker.who === 'the-app-itself') return null
    // ⚑ **Whose ask**, as the ask's own row names it (review): other doors' asks can land between
    // the two rows, so the unanswered one cannot be told by its position.
    return {
      // 🔴 **734 · `732` F-5 — and WHICH agent**, through the ask's own builder, read at the ask
      // and not two seconds later. ⚠️ First, so `723 M57`'s anchor below stays whole.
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
    // ⚑ **Chained FIRST**, so an ask that is answered has cleared the field before the check below
    // reads it — which is why that check asks one question and not two.
    stopping.then(answered, answered)
    void settledWithin(stopping, this.interruptWaitMs)
      .then(() => {
        if (session.stopStillAsked !== stopping || !this.host.isCurrentLife(session)) return
        this.host.publishOurs(session, {
          type: 'stop_unanswered',
          waitedMs: this.interruptWaitMs,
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

  /**
   * 🔴 **The ONE way this app reaches {@link SessionHandle.interrupt}** (397).
   *
   * ## ⛔ Why a method and not a line repeated at every door
   *
   * ⚠️ **`recordTheAsk` used to be called at each door, and one of the four did not call it.**
   * `sendInterrupting` interrupts a running turn to put a replacement in its place, and it wrote
   * only `noteUserCommand`'s breadcrumb — which is gated on `mayControl` and is silent for every
   * commanded caller. ⛔ So the most ordinary interruption in the app, *type while it is working*,
   * recorded nobody, and `howWorkStopped` answered `who: null` for a gesture this app knew the
   * author of.
   *
   * 🔴 **`396` §2.1's lesson, one shape over.** An early `return` made gate membership a property of
   * POSITION; a write repeated at N call sites makes it a property of MEMORY. ⚑ **Membership is a
   * decision here**: the only way to stop a turn is to call this, and calling this records the ask.
   * `the-word-for-a-question-nobody-stopped.test.ts` asserts `handle.interrupt()` appears exactly
   * once in this file, which is the assertion that keeps it true.
   *
   * ## ⚠️ The row goes in first, and on Codex that is the difference between a row and no row
   *
   * ⛔ **`recordTheAsk` before the provider is asked** (395's ordering, unchanged). Claude's
   * `interrupt()` forces a local terminal after a bounded ack; **Codex's awaits the ANSWER to its
   * `turn/interrupt` request, unbounded**, so an app-server that never answers leaves this promise
   * pending for ever (709 corrected this: it said *"accepts the RPC and never completes"*, and an
   * app-server that accepts it releases the wait — `704` H-8 is the one that never answers). ⚑ A row written afterwards would never exist on that path — and
   * since `397` that row is also what closes the questions the interruption threw away.
   *
   * ## 🔴 The questions it throws away are written down HERE, and nowhere else (397)
   *
   * ⛔ **Both adapters settle every open card inside `interrupt()` and write nothing about any of
   * them** — `RequestBroker.settleAll` safe-rejects the lot, so a routed request went on reading
   * `open` while the provider had already been told *no* on somebody's behalf. ⚑ **The ending has to
   * be written by whoever performs the act**, and this is that place: one
   * {@link RequestInterruptedEvent} per still-open request, before the provider is asked, so the
   * rows exist even on a provider that never answers.
   *
   * ⚑ **Not every open request ends**: a question this app raised for the conversation in an
   * earlier turn stays open, and the asker is told of each of its own that does end — see
   * {@link askTheWorkToStop}.
   *
   * ⚠️ **A stop does not come through here**: a question a provider held that died with its
   * process is `abandoned` — see {@link RequestState.interrupted} for why the two must stay
   * different words.
   *
   * 🔴 **And *deliberately* ranges over the ROWS and over nothing else** (496, standing rule 19).
   * ⛔ **It reads as licence for the door and it is not one**: the ruling it rests on is `397`'s — *an act that
   * BOTH stops the turn and ends the conversation still gives `abandoned`* — which decides which
   * ENDING a dead question is written with, and decides nothing about whether a rule may stop the
   * verb.
   *
   * ⚠️ **The read costs a narrow query per interruption, and a conversation that never routed reads
   * nothing at all** — `selectRoutedRequestEvents` is bounded below by the first routing's ordinal,
   * which is NULL when there is none. ⛔ A cheaper *"did anything route"* flag was not added: it
   * would be a second reading of the ledger, free to disagree with the fold.
   *
   * ⚑ **Returns the provider's promise rather than awaiting it**, because {@link interruptAgent}
   * and — since `709`, `704` H-8 — `sendInterrupting` race it against a deadline and must keep the
   * handle on it.
   */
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
  private recordTheAsk(session: HostedSession, by: Caller, reason?: string): void {
    const actor = whoDidIt(by)
    if (actor.who === 'the-app-itself') return
    const ask: WorkInterruptedEvent = {
      type: 'work_interrupted',
      // ⛔ **The word and the conversation are ONE read of one discriminated union**, and they
      // used to be two reads of `sessionSpeakingAs`. ⚑ `WorkInterruptedEvent.agent` is *"present
      // if and only if"* the agent arm; since `501` that is the shape of the value rather than a
      // pairing this writer has to remember.
      by: actor.who,
      ...(actor.who === 'an-agent' ? { agent: actor.agent } : {}),
      ...(reason === undefined ? {} : { reason }),
      // 🔴 **732 · `730` F-4 — and WHO that agent is** — see {@link theIdentityThatAsked}, the
      // builder `stop_unanswered` names its asker with too (`734`).
      ...this.theIdentityThatAsked(actor),
    }
    this.host.publishOurs(session, ask)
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

  /**
   * 🔴 **WHICH identity asked a turn to stop — for both rows an ask writes** (`732`, `734`).
   *
   * ⚑ **Its folded slug** (`SessionStore.identityOf`), for a reader to name through `agentName`
   * (R41) — {@link WorkInterruptedEvent.agentProfile} and {@link StopUnansweredEvent.agentProfile}.
   * ⛔ **Never a display name**: `relayedFromProfile`'s rule — a name frozen onto a durable row would
   * call one agent two things after a rename.
   *
   * ⚑ **One builder, so the ask and its unanswered row cannot name two identities for one act** —
   * {@link recordTheAsk}'s own rule for its two doors (`699`), one row type over. ⚠️ **Empty** for
   * anybody but an agent — a person's ask names nobody — and for a conversation this app holds no
   * identity for: the key is then absent, never a guess.
   */
  private theIdentityThatAsked(actor: ActedBy): { agentProfile?: string } {
    if (actor.who !== 'an-agent') return {}
    const itsIdentity = this.deps.store.identityOf(actor.agent)
    return itsIdentity === null ? {} : { agentProfile: itsIdentity.profileSlug }
  }

  async interruptAgent(id: string, by: Caller, reason?: string): Promise<InterruptOutcome> {
    const outcome = await stopTurn(
      { conversation: id, caller: by, reason },
      {
        waitMs: this.interruptWaitMs,
        currentConversation: (conversation) => this.host.theOneInItsPlace(conversation),
        findSlot: (conversation) => {
          const slot = this.slots.get(conversation)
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
        waitForEnding: (session) => this.whatTheStopOfItsTurnEnds(session, this.interruptWaitMs),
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
    const session = this.slots.get(outcome.agent)?.session
    return session != null && this.reopenedForAnAgent(session, by, { reason })
      ? { ...outcome, reopening: true }
      : outcome
  }

  /**
   * ⚑ **An agent's interrupt reopens a conversation held for its moved sign-in now**, when only the
   * work it runs in the background holds that reopen: the work stops. ⚑ Who asked and why reach the
   * reopened conversation: `interrupt_agent`'s reason in the words a stop is read in, and
   * `message_agent`'s own words with their sender's line. ⚑ A turn is stopped as any interrupt
   * stops one, and its end reopens it; planning and a question open for a person stay the person's.
   */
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

  /**
   * ⚑ **F084 · what the stop of the turn running in it now ends**, once that turn has ended — or
   * `undefined` when no turn runs, or it does not end within `withinMs`: unknown, which is never
   * said as *"ended nothing"*. ⛔ The wait is taken back when it gives up, so a LATER turn's ending is
   * never read as this one's. ⚠️ Asked before the stop, so an ending that comes at once is not missed.
   */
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

  /**
   * **Stop ONE piece of background work** (248) — see {@link SessionHandle.stopBackgroundWork}.
   *
   * ⛔ **What `true` means is that the request went out**, not that the work died: `Query.stopTask`
   * promises only *"a `task_notification` with status 'stopped' will be emitted"*, so the receipt is
   * that notification arriving as a `background_work.ended` and travelling the event channel like any
   * other fact. `233`/`240` are the two dispatches that established the distinction.
   *
   * ⚠️ **`false` rather than a rejection when the adapter has no such method** (Codex before 275).
   * The renderer already gates the button on {@link SessionLiveness.canStopBackgroundWork}, so
   * reaching here is either a race or a caller that did not look — and *"there is nothing of mine
   * you can stop"* is an answer, which is `247` §3's rule for both of these controls. `require()`
   * still throws for an unknown or still-starting session, because that is a different thing being
   * wrong.
   *
   * 🔴 **The ADAPTER's answer is forwarded now, and it used to be invented here** (287 finding 5).
   * This returned `true` after every present method resolved — and both adapters resolve silently
   * when the session is shutting down or the provider object has no stop behind it. So pressing Stop
   * during an ordinary conversation close got *"Stopping… / Asked to stop"* over a request that
   * never left the process, which is this boolean's own wire contract broken by the only code that
   * writes it.
   */
  async stopBackgroundWork(sessionId: string, id: string, _by: Caller): Promise<boolean> {
    void _by
    // ⚠️ Called THROUGH the handle rather than through a extracted reference: `ClaudeSessionHandle`
    // reads `this.machine` and `this.query`, so a `const stop = handle.stopBackgroundWork` would
    // typecheck, ship, and throw on the first press.
    const { handle } = this.host.sessionFor(sessionId, () => {})
    if (handle.stopBackgroundWork === undefined) return false
    return await handle.stopBackgroundWork(id)
  }

  /**
   * **Record which control the user pressed** (097, from 085). See {@link UserCommandEvent} for the
   * whole argument; this is the one way to write one.
   *
   * ⚠️ **Tolerant, and silent when there is no session.** Its only caller is the IPC dispatcher,
   * which runs commands against ids the renderer supplies — a stale Close on a session that already
   * ended is an ordinary thing to do, and it must not turn a no-op command into a thrown one. There
   * is genuinely nothing to append to, so nothing is appended.
   *
   * ⚠️ **`!session` covers TWO states and drops the breadcrumb in both** (097 review, finding 5):
   * an id with no slot at all, and a slot whose provider is still STARTING (`slot.session === null`,
   * the reserved-but-not-registered window 062 introduced). A Close pressed in that window is a real
   * gesture that `host.close()` really honours — and it leaves no trail, because `publishOurs` needs
   * a `HostedSession` to take an ordinal from and there is not one yet. That is a limit of where the
   * ledger begins, not a decision to hide the gesture, and it is written down here rather than left
   * for the next reader to rediscover from an empty query. Recording it would mean giving the
   * reserved slot an ordinal counter of its own, which is 062's design to reopen, not 097's.
   *
   * It goes through {@link RuntimeHost.publishOurs} unchanged, so a breadcrumb is durable,
   * ordinal-stamped and echoed to the window on exactly the terms everything else we author is —
   * including saying out loud when the recording failed. Nothing about it is a special case except
   * who calls it.
   *
   * ⛔ **It takes a caller too, and finding out why is 203's own finding rather than 195's** (203 §1).
   * `ipc.ts` writes three of these breadcrumbs BEFORE the host call they describe, and argues the
   * cost precisely: *"a command refused after the note leaves a breadcrumb for a gesture that did
   * not take effect. That is bounded — each of these four either cannot be refused, refuses only for
   * a session `noteUserCommand` also skips, or refuses with an error the user is shown."* An owner
   * check breaks the middle clause: `close` can now be refused for a session this function would
   * happily write to. Without the check below, a window that may not close a conversation could
   * still write `closed` into its ledger — durable, ordinal-stamped, and echoed to the window that
   * does own it. **Silent rather than thrown**, because a breadcrumb is a note about a gesture and
   * the gesture's own refusal is the answer; two errors for one press would say it twice.
   */
  noteUserCommand(
    sessionId: string,
    command: UserCommandEvent['command'],
    by: Caller,
    target?: string,
  ): void {
    const slot = this.slots.get(sessionId)
    // ⚠️ **{@link mayControl}, and 340 deliberately did not widen it to `mayCommand`.** A
    // commanded `sendInterrupting` or `interrupt` therefore writes NO breadcrumb, silently — and
    // that is the right outcome rather than a gap this missed: this event's own docblock says it
    // records *"which control the USER pressed"*, and no user pressed anything. ⛔ Widening it would
    // put *"the user interrupted this"* in the ledger about a gesture an agent made, which is 039's
    // defect with a different actor. ⚑ What the ledger does hold for a commanded turn is the turn
    // itself; naming the agent that asked for it needs an event that says so, and inventing one here
    // would be this dispatch writing the tools dispatch's vocabulary.
    if (slot && !aPersonTypedIt(by) && !mayControl(slot, by)) return
    const session = slot?.session
    if (!session) return
    this.host.publishOurs(session, { type: 'user_command', command, ...(target ? { target } : {}) })
  }
}
