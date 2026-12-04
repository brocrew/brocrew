import type { RuntimeHostDeps } from '../host-dependencies'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { MailboxKind } from '../../../shared/conversation-events'
import type {
  ResumedSession,
  QueueOutcome,
  WordsKeptForItsStart,
} from '../../../shared/runtime-ipc'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import type { SendRecipientState } from '../../../shared/tool-outcome'
import {
  THE_APP_ITSELF,
  aPersonIsAsking,
  theSurfaceAsking,
  sessionSpeakingAs,
  type RuntimeEventSink,
  type Caller,
} from '../conversation-caller'
import { recheckHandedPaths } from '../handed-path'
import { admitInterrupt } from '../interrupt-rails'
import type { FactsAQueueCarries } from '../message-records'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { TurnOrigin } from '../turn-origin'
import { AStartAfterItsWordsWereKept } from './deliveries'
import type { HostedSession } from './hosted-session'
import type { SessionSlot } from './session-slot'
import { WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS } from './whose-words'
import { heldOrder, type PressStamp } from '../../../shared/mailbox'
import { randomUUID } from 'node:crypto'
import type { DeliveryAndWindow } from './delivery-and-window'
import type { QueuedDeliveries } from './queued-deliveries'
import type { ServiceStarts } from './service-starts'
import type { StopAsks } from './stop-asks'
import type { TurnGate } from './turn-gate'

/** What SendAndQueue reaches in RuntimeHost, each read only when called. */
interface SendAndQueueHost {
  interruptWaitMs(): number
  now(): number
  slots(): Map<string, SessionSlot>
  aPersonsWindowTakesIt(sessionId: string, window: RuntimeEventSink | null): ResumedSession | null
  aReopenCarriesIt(error: unknown, by: Caller, session: HostedSession): boolean
  askTheWorkToStop(session: HostedSession, by: Caller, reason?: string): Promise<void>
  assertCanTakeTurn: TurnGate['assertCanTakeTurn']
  compactBeforeTheNextInput(session: HostedSession): void
  deliverWhenItRuns: DeliveryAndWindow['deliverWhenItRuns']
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  flushQueued(session: HostedSession): void
  inLineWithItsRails: DeliveryAndWindow['inLineWithItsRails']
  itStoppedUnder(session: HostedSession): boolean
  keptUntilItStarts: ServiceStarts['keptUntilItStarts']
  messageDestination(address: string): string | null
  nonPersonStopRefusal(session: HostedSession, by: Caller): ReturnType<typeof admitInterrupt> | null
  noteUserCommand: StopAsks['noteUserCommand']
  originOf(by: Caller): TurnOrigin | null
  queueAs: QueuedDeliveries['queueAs']
  requireToMessage(sessionId: string, by: Caller, messageAct?: string): HostedSession
  runsNow(sessionId: string): boolean
  sayWhenTheStopGoesUnanswered(session: HostedSession, stopping: Promise<void>, by: Caller): void
  send(
    sessionId: string,
    text: string,
    by: Caller,
    attachments?: readonly HandedPath[],
    facts?: FactsAQueueCarries,
  ): Promise<WordsKeptForItsStart | void>
  stateMayHaveMoved(conversation: string): void
  stateOfARecordedMessage(owner: string, id: string): SendRecipientState
  takesADeliveryNow(sessionId: string): boolean
  tellWhoeverGaveTheWork(holder: string): void
  theOneInItsPlace(sessionId: string): string
  waitForIdle(session: HostedSession): Promise<void>
  whatTheseWordsAre: TurnGate['whatTheseWordsAre']
  settledWithin(promise: Promise<unknown>, ms: number): Promise<boolean>
}

type SendAndQueueDeps = Pick<RuntimeHostDeps, 'store'>

/** The interrupting send and the held-message queue: what a person's words and an agent's words go through. */
export class SendAndQueue {
  constructor(
    private readonly readDeps: () => SendAndQueueDeps,
    private readonly host: SendAndQueueHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): SendAndQueueDeps {
    return this.readDeps()
  }

  /**
   * Interrupt the running turn, wait for it to terminalize, then send the message.
   *
   * The runtime deliberately refuses an overlapping `send` — one live turn per session is a
   * `SessionMachine` invariant (008), and relaxing it would let two turns race for the same
   * provider. So this does not weaken that rule; it COMPOSES the two primitives the contract
   * already guarantees. That composition belongs here rather than in the renderer, because it has
   * to await the terminal turn, and a renderer that fired interrupt-then-send optimistically would
   * hit the very overlap the runtime rejects.
   *
   * A plain `send` remains the right call when the session is idle — this is the "I've changed my
   * mind, do this instead" path. Claude's interrupt bounds its ack and forces its own terminal
   * (074); Codex's awaits its `turn/interrupt` request with no bound of its own (395), so the host
   * bounds the acknowledgement wait using {@link interruptAgent}'s bound (709). After that,
   * {@link waitForIdle} waits for the handle to become idle or retire. ⚑ `704` made the common
   * Codex case end: an interrupt asked before the turn was running used to be refused by Codex and
   * the turn run to its end (`smoke:ui` step 48).
   */
  async sendInterrupting(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[] = [],
  ): Promise<WordsKeptForItsStart | void> {
    const speaker = sessionSpeakingAs(by)
    const destination =
      speaker !== null && this.deps.store.recordedOne(speaker) !== null
        ? this.host.messageDestination(sessionId)
        : null
    const facts: FactsAQueueCarries =
      destination === null
        ? {}
        : { messageAct: `message_act_${randomUUID()}`, addressedAs: sessionId }
    const target = destination === null ? sessionId : this.host.theOneInItsPlace(destination)
    // When nothing runs, the words go through the ordinary wake and send.
    if (!this.host.runsNow(target) && (destination !== null || theSurfaceAsking(by) !== null)) {
      return this.host.send(target, text, by, attachments, facts)
    }
    const session = this.host.requireToMessage(target, by, facts.messageAct)
    // ⚑ **The turn this press is aimed at, read before anything is awaited.** The gate and the path
    // check below take time, and a turn can end inside them and another start from a plain send. The
    // stop is for the turn that was running when the press was made, and for no later one:
    // `itsTurnRuns` below asks again whether that turn is still the one running. `null` is *no turn
    // was running*: nothing to stop and nothing to wait for, so the words are a plain send.
    const pressedOn = session.handle.status() === 'idle' ? null : session.turnsEnded
    // ⚠️ **The queue is held back for the whole of this, and without it the queued message JUMPS
    // THE INTERRUPT** (found in review). `interrupt()` terminalizes the running turn, which emits
    // `status: idle` — the exact signal {@link flushQueued} waits for. That event is delivered on a
    // microtask scheduled inside `interrupt()`, so it lands BEFORE this function resumes: the queued
    // message starts its own turn, `waitForIdle` below then sees `working` again, and by the time
    // the replacement is sent the user has had two turns where they asked for one, in the wrong
    // order, having pressed a button that means "instead of".
    //
    // The queue is held rather than discarded: the user never cancelled that message, so it still
    // goes. 🔴 **D-027 · R2 — with the words they just sent, in one turn, oldest first**
    // ({@link itJoinsWhatWaits}); and where it cannot join them, after the turn they asked for,
    // which is the order they asked for.
    //
    // 🔴 **The latch is raised FIRST, and 232 §3 is why** (found reviewing this diff). ⛔ **It used
    // to sit below the gate and the path re-check, and 232 turned that re-check into a filesystem
    // round trip** — so a turn that terminalized inside the window let `flushQueued` start the
    // queued message's own turn, and the latch arrived to hold a queue that had already gone.
    // Measured: `["the first thing","the one that was waiting","no, do THIS"]` — the queued message
    // consumed and its answer destroyed by an interrupt aimed at a different turn, which is exactly
    // the disorder the paragraph above exists to forbid. ⚑ **Raising it before anything that can
    // refuse costs nothing**, because the `finally` releases it and flushes on every way out.
    session.holdingQueue += 1
    try {
      if (pressedOn === null) return await this.host.send(target, text, by, attachments, facts)
      // ⚑ **708 · a person's command is refused HERE too**, above the interrupt, so a command that
      // carries attachments does not stop the turn it was going to replace.
      try {
        await this.host.assertCanTakeTurn(session, 'send', {
          text,
          attached: attachments.length,
          from: this.host.originOf(by),
        })
      } catch (error) {
        if (!aPersonIsAsking(by) || !this.host.aReopenCarriesIt(error, by, session)) throw error
        // ⚑ The sign-in moved: the stop still goes, and the words are held for the reopen. What they
        // are is decided here all the same, before the stop, as the gate decides it.
        await this.host.whatTheseWordsAre(session, {
          text,
          attached: attachments.length,
          from: this.host.originOf(by),
        })
      }
      // ⛔ **The paths are checked BEFORE the running turn is killed** (216 §3, found in review):
      // everything that can refuse must refuse before the destructive act.
      const chosen = await recheckHandedPaths(attachments, session.cwd)
      if ('refusal' in chosen) throw new Error(chosen.refusal)
      // ⚑ **Only the turn the press was made on is stopped.** If it has ended, whatever runs now
      // started after the press, and the words go as they would to any running turn: held behind it.
      const itsTurnRuns = (): boolean =>
        session.turnsEnded === pressedOn && session.handle.status() !== 'idle'
      if (itsTurnRuns()) {
        const refusal = this.host.nonPersonStopRefusal(session, by)
        if (refusal !== null) throw new Error(refusal.reason)
      }
      // 🔴 **Card 796 · the words are held from the press, as a Queue holds them**: the same held
      // message and record, so an app that stops before the turn has stopped finds them at its next
      // launch, and a Cancel, a restart or a replacement treats them as it treats a Queue's words.
      // The flush this press lets go of sends them ({@link sendInterrupting}'s `finally`).
      // 🔴 **D-027 · R2 — with everything that waits, oldest first**, where they can join it;
      // otherwise they are the replacement, and go first and alone ({@link queueAs} places them).
      const held = await this.host.queueAs(
        session.id,
        text,
        by,
        attachments,
        'work',
        facts,
        WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
        'with-what-waits',
      )
      // ⛔ **085's breadcrumb, written once the words are held** (150, 148 L2): a press refused
      // above leaves no trail saying the person interrupted something (`039`), and a failure
      // part-way through the stop below still leaves the gesture recorded.
      this.host.noteUserCommand(session.id, 'interrupted_to_send', by)
      if (itsTurnRuns()) await this.stopThe(session, by)
      // A provider that retired instead hands the held words on to its next start: started here, so
      // the press is answered as a send to a stopped conversation is, a failed start included.
      if (held.outcome === 'queued' && this.host.itStoppedUnder(session)) {
        try {
          await this.host.ensureRunning(session.id, theSurfaceAsking(by))
        } catch (error) {
          return { kept: { messageId: held.messageId, why: errorMessage(error) } }
        }
        await this.host
          .slots()
          .get(session.id)
          ?.session?.flushing?.catch(() => undefined)
        return
      }
    } finally {
      // ⚑ **720 · `709` F-7 — this press's hold, and only this press's.** A second press still in
      // flight keeps the queue held; the last one out lets it go.
      session.holdingQueue -= 1
      // ⚑ **D-018 · a hold let go marks**: a turn that ended inside it had its `status: idle` row
      // flushed while the hold stood, which counted nothing, so a send refused after it leaves the
      // conversation idle with no countdown — counted again here ({@link idleEnoughToStop}).
      this.host.stateMayHaveMoved(session.id)
      // ⚑ **The flush that sends the held words**, with whatever waits, once the turn has stopped.
      // In the `finally`, so a refusal also releases the queue it was holding — otherwise a message
      // queued before a refused interrupt waits for an idle that was swallowed.
      this.host.compactBeforeTheNextInput(session)
      this.host.flushQueued(session)
      // ⚑ **F075 — and the givers of work this press cut are asked again, now the hold is let go**:
      // while it stood, the person's words were about to drive that work and no notice was said
      // ({@link aDeliveryIsAboutToDriveIt}), so a send refused here would leave it said by nothing.
      if (session.holdingQueue === 0) this.host.tellWhoeverGaveTheWork(session.id)
    }
    // ⚑ **Answered once the words are held and the turn the press was made on has stopped** — and,
    // when this press let the queue go, once the flush it started has handed its first turn over,
    // which carries the first replacement held and not necessarily these words. ⚠️ While another
    // press still holds the queue, this one answers with its words held. Two presses' words go in
    // the order they were held, as a Queue's do ({@link queueAs}).
    await session.flushing?.catch(() => undefined)
  }

  /**
   * Stop the turn a Stop and send was pressed on, and wait until it has ended. A provider that
   * retires instead hands the held words on to its next start ({@link handOnWhatItHeld}).
   */
  private async stopThe(session: HostedSession, by: Caller): Promise<void> {
    // ⛔ **Through {@link askTheWorkToStop} since `397`**, so this stop is recorded as every
    // other door's is.
    //
    // 🔴 **709 · the ask is BOUNDED, as {@link interruptAgent}'s is** (`704` H-8): Codex's
    // `interrupt()` awaits its `turn/interrupt` request with no bound of its own (395), and an
    // app-server that never answered held this verb for good, and every held message behind it.
    // ⚑ `settledWithin` releases the WAITER, not the work: the request stays in flight.
    const asked = this.host.askTheWorkToStop(session, by)
    // 🔴 **723 · R83 — this ask is said when it goes unanswered, too**, and a person's Stop joins it.
    this.host.sayWhenTheStopGoesUnanswered(session, asked, by)
    // ⛔ **`void`-ed on the timeout path rather than left unhandled** — {@link interruptAgent}'s
    // reason: the interrupt is still running, and a rejection nobody awaits is an unhandled one.
    asked.catch((error: unknown) => {
      console.warn(`runtime session ${session.id} failed to interrupt: ${errorMessage(error)}`)
    })
    await this.host.settledWithin(asked, this.host.interruptWaitMs())
    if (this.host.itStoppedUnder(session)) return
    // The interrupt acknowledgement can precede the end of the turn.
    await this.host.waitForIdle(session)
  }

  /**
   * Hold a message until the running turn ends, then send it. Unlike {@link sendInterrupting}, this preserves the running turn's work.
   *
   * ⚠️ **An idle session SENDS rather than refusing, and that is the race being answered, not
   * papered over.** The renderer decided "queue" against a status that had already crossed a process
   * boundary; the turn it meant to wait behind can end in that gap. Refusing would reject a press
   * that was right when it was made. The caller is told which happened — see {@link QueueOutcome} —
   * because the two leave different transcripts and only one leaves something to cancel.
   */
  queueMessage(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[] = [],
    /**
     * 🔴 **What is being held — `work` unless a caller says otherwise** (394). ⚠️ It chose a slot
     * until D-010; every message has one now, and the word decides only who may take it back.
     */
    kind: MailboxKind = 'work',
    /**
     * 🔴 **`TurnFacts`, minus the two a caller may not state** (414, from 406 and 413) — the
     * same type {@link send} takes since `670`: {@link FactsAQueueCarries}.
     *
     * ⛔ **They have to be on THIS method and not only on `send`, because the branch a busy parent
     * takes never reaches `send`**: they are held on the mailbox entry and put on the turn at the
     * flush. ⚑ `TurnFacts.report` is `406`'s, `TurnFacts.carriedFor` is `413`'s.
     *
     * ⛔ **`giving` and `rebriefing` are REMOVED by type** (412, 414; a piece since D-016). A brief
     * is {@link giveWork}'s alone and a new brief {@link updateWork}'s — their rails decide what a
     * piece is and whose — so a caller allowed to name one here could make any message claim to hand
     * over work that nothing recorded.
     */
    facts: FactsAQueueCarries = {},
    /**
     * 🔴 **What the CALLER says these words are** (415, HO-021 §1) — see {@link AGENT_MESSAGE_KINDS}.
     *
     * ⛔ **The app cannot read this off `by` and `412` measured what happens when it tries**: it
     * answered *this is work* for every message an agent sent, so a parent asking its stalled child
     * what happened opened another task. ⚑ **The caller declares; the app does not guess** — and
     * since D-016 no message is work at all: a piece is given with `give_work`.
     *
     * ⛔ **Recorded ONLY when the caller is an agent** ({@link whoseWordsTheseAre}): what an app-side
     * caller or a window passes here is inert.
     */
    says: AgentMessageKind = WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
    onRecipient?: (recipient: string) => void,
  ): Promise<QueueOutcome> {
    if (!aPersonIsAsking(by)) {
      return this.queueNow(sessionId, text, by, attachments, kind, facts, says, onRecipient)
    }
    // Card 743 · a person's press takes its place in the held order as it is pressed, and a later
    // press is held behind it until it is held, sent or refused, its words' next start included.
    const pressed = this.stampAPress(sessionId)
    const unsettled = this.unsettledPresses.get(sessionId) ?? []
    this.unsettledPresses.set(sessionId, [...unsettled, pressed])
    const outcome = this.queueNow(
      sessionId,
      text,
      by,
      attachments,
      kind,
      facts,
      says,
      onRecipient,
      pressed,
    )
    const settle = (): void => {
      const left = (this.unsettledPresses.get(sessionId) ?? []).filter((one) => one !== pressed)
      if (left.length === 0) this.unsettledPresses.delete(sessionId)
      else this.unsettledPresses.set(sessionId, left)
      // Only a later press held behind this one needs the flush; anything else goes as it would.
      const session = this.host.slots().get(this.host.theOneInItsPlace(sessionId))?.session
      const waitedBehindIt = session?.mailbox.some(
        (one) =>
          one.pressed !== undefined &&
          heldOrder({ pressed, since: pressed.at }, { pressed: one.pressed, since: one.since }) < 0,
      )
      if (session != null && waitedBehindIt === true) this.host.flushQueued(session)
    }
    void outcome.then(settle, settle)
    return outcome
  }

  /** Per conversation, a person's Queue presses not yet held, sent or refused. */
  private readonly unsettledPresses = new Map<string, readonly PressStamp[]>()
  private presses = 0

  /** Whether a press made before `pressed` is not yet held, sent or refused. */
  anEarlierPressIsUnsettled(conversation: string, pressed: PressStamp): boolean {
    return this.unsettledPressesOf(conversation).some(
      (one) => heldOrder({ pressed: one, since: one.at }, { pressed, since: pressed.at }) < 0,
    )
  }

  /** Presses made to this conversation, or to one it took the place of. */
  private unsettledPressesOf(conversation: string): PressStamp[] {
    const itself = this.host.theOneInItsPlace(conversation)
    return [...this.unsettledPresses].flatMap(([address, presses]) =>
      this.host.theOneInItsPlace(address) === itself ? presses : [],
    )
  }

  /** Never before anything already held there, so a clock set back cannot put a press ahead. */
  private stampAPress(conversation: string): PressStamp {
    const held = this.host.slots().get(this.host.theOneInItsPlace(conversation))?.session?.mailbox
    const newest = Math.max(
      0,
      ...(held ?? []).map((one) => one.pressed?.at ?? one.since),
      ...this.unsettledPressesOf(conversation).map((one) => one.at),
    )
    return { at: Math.max(this.host.now(), newest), n: ++this.presses }
  }

  private queueNow(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: FactsAQueueCarries,
    says: AgentMessageKind,
    onRecipient?: (recipient: string) => void,
    pressed?: PressStamp,
  ): Promise<QueueOutcome> {
    // ⚠️ **Not `async`, and that is a timing fact rather than style** (657). An `async` method that
    // returns another's promise resolves several microtasks later than that promise does, and a
    // caller that looks at the conversation the moment this answers — `648`'s own tests do — would
    // find a fast turn already over. ⚑ Every throw is still a rejection: {@link queueAs} is async.
    //
    // ⚑ **Card 103 — a conversation that cannot take it this instant is started for these words**,
    // behind what arrived before it, and only on that branch is anything awaited first: the timing
    // fact above is about a conversation that is already running.
    // ⚠️ The question is asked inside a `try`, so a store that fails to answer it is a REJECTION
    // like every other refusal here, and never a throw out of this non-`async` method.
    let now: boolean
    try {
      now = this.host.takesADeliveryNow(sessionId)
    } catch (error) {
      return Promise.reject(error)
    }
    const into = (to: string, onAStop?: (to: string) => Promise<QueueOutcome>) =>
      this.host.queueAs(
        to,
        text,
        by,
        attachments,
        kind,
        facts,
        says,
        'as-it-finds-it',
        onAStop,
        pressed,
      )
    const startedThenHandedOver = (address: string): Promise<QueueOutcome> =>
      this.host.deliverWhenItRuns(
        address,
        text,
        by,
        attachments,
        says,
        (to) => {
          onRecipient?.(to)
          return into(to)
        },
        facts.messageAct,
      )
    // ⚑ Straight in; words a stop caught on their way go after what waited for its start, as their
    // own turn (only a person's send goes first, card 613).
    if (now) return into(sessionId, startedThenHandedOver)
    // ⚑ This app's words for a stopped conversation are kept first, then it is started
    // ({@link keepThenStart}). A person's or an agent's reach here only in a race or while its launch
    // is in flight: their own doors keep first for a stopped conversation (`send`,
    // {@link holdAgentMessageForStart}).
    if (by !== THE_APP_ITSELF) return startedThenHandedOver(sessionId)
    return this.keepThenStart(
      sessionId,
      text,
      by,
      attachments,
      kind,
      facts,
      says,
      into,
      onRecipient,
    )
  }

  /**
   * Card 103 · words for a conversation that is not running: kept in its record, then it is
   * started — in the person's window when a person wrote (R5) — so its start delivers them with
   * whatever else waited. In arrival order, its rails asked as any start's are
   * ({@link inLineWithItsRails}); one that runs by its turn in the line takes them straight in. A
   * start that fails leaves them kept ({@link AStartAfterItsWordsWereKept}).
   */
  keepThenStart(
    address: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: FactsAQueueCarries,
    says: AgentMessageKind,
    straightIn: (to: string) => Promise<QueueOutcome>,
    onRecipient?: (recipient: string) => void,
  ): Promise<QueueOutcome> {
    const window = theSurfaceAsking(by)
    return this.host.inLineWithItsRails(
      address,
      text,
      by,
      attachments,
      facts.messageAct,
      async (to, runs) => {
        onRecipient?.(to)
        if (runs) {
          this.host.aPersonsWindowTakesIt(to, window)
          return straightIn(to)
        }
        const kept = await this.host.keptUntilItStarts(to, text, facts, kind, {
          by,
          says,
          attachments,
        })
        try {
          // ⚑ `to`, not the id this answers: replacements are read only at startup and only shrink
          // (`replacedBy`), so the conversation in its place cannot change while it starts.
          await this.host.ensureRunning(to, window)
        } catch (error) {
          throw new AStartAfterItsWordsWereKept(to, kept.messageId, error)
        }
        await this.host
          .slots()
          .get(to)
          ?.session?.flushing?.catch(() => undefined)
        return this.host.stateOfARecordedMessage(to, kept.messageId).kind === 'started'
          ? { outcome: 'sent' }
          : { outcome: 'queued', messageId: kept.messageId }
      },
    )
  }
}
