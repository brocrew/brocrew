import type { RuntimeHostDeps } from '../host-dependencies'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { UserCommandEvent, MailboxKind } from '../../../shared/conversation-events'
import type { UserTurnEvent } from '../../../shared/human-answer-contracts'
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
import type { FactsAQueueCarries, ThePieceATurnCarries, TurnFacts } from '../message-records'
import { RecordWriteFailed } from '../record-write'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { AStopAskedFor, TurnOrigin } from '../turn-origin'
import { AStartAfterItsWordsWereKept } from './deliveries'
import type { WordsForTheNextStart, ProviderHandover, HostedSession } from './hosted-session'
import type { SessionSlot } from './session-slot'
import {
  type WhatTheGateDecided,
  type WhatTheGateIsAsked,
  WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
  whoseWordsTheseAre,
} from './whose-words'
import { StoppedBeforeSend, TurnInProgress } from '@brobot2/runtime'
import { randomUUID } from 'node:crypto'

/** What SendAndQueue reaches in RuntimeHost, each read only when called. */
interface SendAndQueueHost {
  interruptWaitMs(): number
  slots(): Map<string, SessionSlot>
  aPersonsWindowTakesIt(sessionId: string, window: RuntimeEventSink | null): ResumedSession | null
  aReopenCarriesIt(error: unknown, by: Caller, session: HostedSession): boolean
  askTheWorkToStop(session: HostedSession, by: Caller, reason?: string): Promise<void>
  assertCanTakeTurn(
    session: HostedSession,
    verb: 'send' | 'queue',
    content: WhatTheGateIsAsked,
  ): Promise<WhatTheGateDecided>
  beginImmediateMoveHandoff(session: HostedSession, by: Caller, turn: UserTurnEvent): object
  forgetReplyHandoff(handoff: object): void
  compactBeforeTheNextInput(session: HostedSession): void
  deliverWhenItRuns<T>(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    _says: AgentMessageKind | null,
    deliver: (to: string) => Promise<T>,
    messageAct?: string,
  ): Promise<T>
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  flushQueued(session: HostedSession): void
  handToProvider(
    session: HostedSession,
    text: string,
    handed: readonly HandedPath[],
    handing: ThePieceATurnCarries | null,
    drives: string | null,
    about: string | null,
    from: TurnOrigin | null,
    authorship: Pick<
      UserTurnEvent,
      'attribution' | 'work' | 'relayedFrom' | 'appNotice' | 'movedFrom' | 'says'
    >,
    decided?: WhatTheGateDecided,
    interrupting?: AStopAskedFor,
  ): ProviderHandover
  inLineWithItsRails<T>(
    address: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    messageAct: string | undefined,
    atItsTurn: (to: string, runs: boolean) => Promise<T>,
  ): Promise<T>
  itJoinsWhatWaits(session: HostedSession, text: string, from: TurnOrigin | null): boolean
  itStoppedUnder(session: HostedSession): boolean
  keptUntilItStarts(
    to: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind,
    left?: WordsForTheNextStart,
  ): Promise<Extract<QueueOutcome, { outcome: 'queued' }>>
  messageDestination(address: string): string | null
  nonPersonStopRefusal(session: HostedSession, by: Caller): ReturnType<typeof admitInterrupt> | null
  noteUserCommand(
    sessionId: string,
    command: UserCommandEvent['command'],
    by: Caller,
    target?: string,
  ): void
  originOf(by: Caller): TurnOrigin | null
  profileOf(conversation: string): string | null
  publishOurs(
    session: HostedSession,
    event: UserTurnEvent,
    at?: number,
    moveHandoff?: object,
    personalHandover?: number,
  ): void
  publishStateIfChanged(session: HostedSession): void
  queueAs(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: TurnFacts,
    says: AgentMessageKind | null,
    mode: 'as-it-finds-it' | 'after-a-lost-race' | 'with-what-waits',
    onAStop?: (to: string) => Promise<QueueOutcome>,
  ): Promise<QueueOutcome>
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
  whatTheseWordsAre(
    session: HostedSession,
    content: WhatTheGateIsAsked,
  ): Promise<WhatTheGateDecided>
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
    // {@link runSendInterrupting} asks again whether that turn is still the one running. `null` is
    // *no turn was running*, which has nothing to stop.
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
      // ⚑ **708 · a person's command is refused HERE too**, above the interrupt, so a command that
      // carries attachments does not stop the turn it was going to replace. 🔴 **713 · and its
      // answer is CARRIED** (`708` H-4): the second gate and the handover, after the stop, take it
      // rather than asking a list that may have moved while the interrupt waited — so `R42`'s
      // refusal comes before the stop or not at all. ⚠️ Except on the lost-race hold below, which
      // asks the queue's gates again (670) — see {@link WhatTheGateDecided}.
      let decided: WhatTheGateDecided
      let itsSignInMoved = false
      try {
        decided = await this.host.assertCanTakeTurn(session, 'send', {
          text,
          attached: attachments.length,
          from: this.host.originOf(by),
        })
      } catch (error) {
        if (!aPersonIsAsking(by) || !this.host.aReopenCarriesIt(error, by, session)) throw error
        // ⚑ The sign-in moved: the stop still goes, and the words go with the reopen. What they
        // are is decided here all the same, before the stop, as the gate decides it.
        decided = await this.host.whatTheseWordsAre(session, {
          text,
          attached: attachments.length,
          from: this.host.originOf(by),
        })
        itsSignInMoved = true
      }
      // ⛔ **The paths are checked BEFORE the running turn is killed** (216 §3, found in review).
      // Checked only down in `runSendInterrupting` — which is where it sat — a vanished path
      // destroyed however much thinking was in flight and THEN refused to send anything, leaving
      // the breadcrumb below saying the user interrupted to send a message that never went. ⚑ Same
      // reasoning as the gate on the line above: this method composes two acts, and everything that
      // can refuse must refuse before the destructive one. It is asked again at the send, and that
      // is not redundant — see the comment there.
      const chosen = await recheckHandedPaths(attachments, session.cwd)
      if ('refusal' in chosen) throw new Error(chosen.refusal)
      // ⛔ **085's breadcrumb, written where BOTH of its failures are avoided** (150, 148 L2).
      //
      // It used to be written by the IPC dispatcher, before this method was even called, and its
      // own comment explained why: this composes an interrupt and a send, the send can throw after
      // the interrupt has landed, and a breadcrumb written afterwards would lose the gesture that
      // stopped the turn. True — and it meant a turn REFUSED by the gate above left a trail saying
      // the user interrupted something, which they did not. `039`: the ledger may not claim a
      // gesture happened.
      //
      // ⚑ **Immediately after the gate and before anything moves is the one point where neither
      // failure exists.** Above it, nothing has happened yet and every refusal is silent; below it,
      // the interruption is going to be attempted, so a failure part-way through still leaves the
      // gesture recorded. The verb is the gesture's, so it belongs to the gesture rather than to
      // the transport that carried it.
      this.host.noteUserCommand(session.id, 'interrupted_to_send', by)
      return await this.runSendInterrupting(
        session,
        text,
        attachments,
        by,
        decided,
        itsSignInMoved,
        facts,
        pressedOn,
      )
    } finally {
      // ⚑ **720 · `709` F-7 — this press's hold, and only this press's.** A second press still in
      // flight keeps the queue held; the last one out lets it go.
      session.holdingQueue -= 1
      // ⚑ **D-018 · a hold let go marks**: a turn that ended inside it had its `status: idle` row
      // flushed while the hold stood, which counted nothing, so a send refused after it leaves the
      // conversation idle with no countdown — counted again here ({@link idleEnoughToStop}).
      this.host.stateMayHaveMoved(session.id)
      // Whatever this turn did to the queue, the next idle is the queued message's turn to go — and
      // that idle has already passed if the send above was fast. Re-checked here so a message queued
      // before the interrupt is not left waiting for an event that has been and gone. ⚑ **In the
      // `finally` rather than after it** (232, review): the latch now goes up before anything that
      // can refuse, so a refusal must release the queue it was holding — otherwise a message queued
      // before a refused interrupt waits for an idle that was swallowed. 🔴 **D-027 · and where the
      // words joined what waits, this is the flush that sends them all, as one turn.**
      this.host.compactBeforeTheNextInput(session)
      this.host.flushQueued(session)
      // ⚑ **F075 — and the givers of work this press cut are asked again, now the hold is let go**:
      // while it stood, the person's words were about to drive that work and no notice was said
      // ({@link aDeliveryIsAboutToDriveIt}), so a send refused here would leave it said by nothing.
      if (session.holdingQueue === 0) this.host.tellWhoeverGaveTheWork(session.id)
    }
  }

  private async runSendInterrupting(
    session: HostedSession,
    text: string,
    attachments: readonly HandedPath[],
    by: Caller,
    /** 🔴 **713 · `708` H-4 — the first gate's answer**, from above the interrupt. */
    decided: WhatTheGateDecided,
    /** Whether the first gate found the sign-in moved: then the words are held for the reopen. */
    itsSignInMoved: boolean,
    facts: FactsAQueueCarries,
    /** {@link sendInterrupting}: how many turns had ended when the press was made, or `null`. */
    pressedOn: number | null,
  ): Promise<WordsKeptForItsStart | void> {
    // ⚑ **Only the turn the press was made on is stopped.** If it has ended, whatever runs now
    // started after the press, and the words go as they would to any running turn: held behind it.
    if (
      pressedOn !== null &&
      session.turnsEnded === pressedOn &&
      session.handle.status() !== 'idle'
    ) {
      const refusal = this.host.nonPersonStopRefusal(session, by)
      if (refusal !== null) throw new Error(refusal.reason)
      // ⛔ **Through {@link askTheWorkToStop} since `397`, and it used to be a bare call.** This is
      // the fourth door that stops a turn and the only one that recorded nothing — see that method
      // for what the silence cost. ⚑ **Inside the `!== 'idle'` branch**, which is the one condition
      // that genuinely belongs to it: an idle session is not interrupted at all, and a row saying it
      // was would be `039`'s rule broken — *the ledger may not claim a gesture happened*.
      //
      // 🔴 **709 · the ask is BOUNDED, as {@link interruptAgent}'s is** (`704` H-8). ⛔ It was awaited
      // whole, and Codex's `interrupt()` awaits its `turn/interrupt` request with no bound of its own
      // (395) — so an app-server that never answered held this verb for good, kept `holdingQueue`
      // up, and held every queued message behind it, even when Codex had already ENDED the turn it
      // was asked about. ⚑ `settledWithin` releases the WAITER, not the work: the request stays in
      // flight, and whatever Codex does with it later still ends the turn.
      const asked = this.host.askTheWorkToStop(session, by)
      // 🔴 **723 · R83 — this ask is said when it goes unanswered, too**, and a person's Stop joins it.
      this.host.sayWhenTheStopGoesUnanswered(session, asked, by)
      // ⛔ **`void`-ed on the timeout path rather than left unhandled** — {@link interruptAgent}'s
      // reason: the interrupt is still running, and a rejection nobody awaits is an unhandled one.
      asked.catch((error: unknown) => {
        console.warn(`runtime session ${session.id} failed to interrupt: ${errorMessage(error)}`)
      })
      await this.host.settledWithin(asked, this.host.interruptWaitMs())
      // A retired handle takes no words; carry them to its next start, after its exit.
      if (this.host.itStoppedUnder(session))
        return this.host.send(session.id, text, by, attachments, facts)
      // The interrupt acknowledgement can precede the end of the turn.
      await this.host.waitForIdle(session)
      // A provider that did not answer the Stop retires: the words go to its next start.
      if (this.host.itStoppedUnder(session))
        return this.host.send(session.id, text, by, attachments, facts)
    }
    // 🔴 **D-027 · R2 — after the stop, these words go in with everything that waits, oldest
    // first** ({@link itJoinsWhatWaits}): held last, then sent together by the flush this press lets
    // go of ({@link sendInterrupting}'s `finally`). ⚑ The queue's gates are asked of them, as they
    // are of every held message, and the flush asks the turn's own.
    if (this.host.itJoinsWhatWaits(session, text, this.host.originOf(by))) {
      await this.host.queueAs(
        session.id,
        text,
        by,
        attachments,
        'work',
        facts,
        WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
        'with-what-waits',
      )
      return
    }
    // ⚑ A sign-in found moved before the stop holds the words for the reopen, as a person's send
    // does ({@link sendAs}).
    if (itsSignInMoved) {
      await this.host.queueAs(
        session.id,
        text,
        by,
        attachments,
        'work',
        facts,
        WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
        'after-a-lost-race',
      )
      return
    }
    // ⛔ **Asked AGAIN, immediately before the send** (149, from 148 M1). The check at the top of
    // `sendInterrupting` was made before the interrupt and the wait for the turn to end. The
    // machine credential can move inside that window, and a replacement turn is exactly the kind
    // that would then go out on the child the user is trying to leave behind. Cheap in the ordinary
    // case: the answer latches, so a session already refused never reads the Keychain twice.
    // ⚑ **708 · the same `this.host.originOf(by)` as the handover below** — see {@link sendAs}.
    // 🔴 **713 · and the first gate's `decided`**, so what this asks again is the credential and the
    // session, never which command these words are (`708` H-4).
    try {
      await this.host.assertCanTakeTurn(session, 'send', {
        text,
        attached: attachments.length,
        from: this.host.originOf(by),
        decided,
      })
    } catch (error) {
      // ⚑ …and one that moved while the stop waited holds them the same way.
      if (!aPersonIsAsking(by) || !this.host.aReopenCarriesIt(error, by, session)) throw error
      await this.host.queueAs(
        session.id,
        text,
        by,
        attachments,
        'work',
        facts,
        WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
        'after-a-lost-race',
      )
      return
    }
    // ⚠️ Asked a second time because a file can go away while the turn is ending.
    // `sendInterrupting` asks first so the interrupt never happens for a message that was never
    // going to send; this one is the honest answer about what is on disk NOW.
    const handed = await recheckHandedPaths(attachments, session.cwd)
    if ('refusal' in handed) throw new Error(handed.refusal)
    // ⛔ **No piece, and it is not an omission** (412). This path is reached from
    // `sendInterrupting`, which is a person's gesture in the composer — and only `give_work` gives a
    // piece, so there is none here to name.
    //
    // ⚑ **The origin is DERIVED here and not hard-coded to `null`** (414), even though `410`'s
    // census says no agent tool reaches this door today. ⛔ Writing the person in by hand would be
    // one more per-producer decision, and this dispatch exists because `406` made three of those
    // and `410` counted the two that were missed. The derivation costs a caller-shaped test and
    // answers *a person* for every caller that is one.
    //
    // 🔴 **670 · the row is BUILT before the handover and published after it** (`657` F-e) — the
    // ordering `657` F5 gave {@link send}. ⛔ Its authorship reads the caller's identity row, and
    // that read ran after the words had left, so a read that failed there reported a delivered
    // interruption as failed. ⚑ Built here, a failed read refuses while nothing has been sent.
    const turn: UserTurnEvent = {
      type: 'user_turn',
      text,
      ...(handed.paths.length > 0 ? { attachments: handed.paths } : {}),
      // ⛔ **The third door, and it was the one nothing had ever asked about** (413). Only a window
      // reaches it through the product — the composer's interrupt-and-send — so it published
      // unmarked turns and was right by accident. ⚑ `RuntimeHost` is a class an agent tool holds a
      // narrowed view of; *"right by accident"* is what {@link whoseWordsTheseAre} exists to stop
      // being the reason.
      ...whoseWordsTheseAre(by, this.host.profileOf),
    }
    const moveHandoff = this.host.beginImmediateMoveHandoff(session, by, turn)
    const personalWorkTurnBefore = session.personalWorkTurn
    const personalHandover = session.personalHandover + 1
    let handover: ProviderHandover
    try {
      handover = this.host.handToProvider(
        session,
        text,
        handed.paths,
        null,
        null,
        null,
        this.host.originOf(by),
        turn,
        decided,
      )
      await handover.accepted
    } catch (error) {
      if (error instanceof TurnInProgress && session.personalHandover === personalHandover)
        session.personalWorkTurn = personalWorkTurnBefore
      if (session.moveRequestHandoff === moveHandoff) session.moveRequestRowPending = false
      this.host.forgetReplyHandoff(moveHandoff)
      if (
        !(error instanceof TurnInProgress) &&
        !(error instanceof StoppedBeforeSend) &&
        this.host.itStoppedUnder(session)
      ) {
        // The provider retired before taking the words (a settings apply that timed out): they go
        // to its next start, as a plain send's do.
        return this.host.send(session.id, text, by, attachments, facts)
      }
      // 🔴 **670 · a replacement that loses the race is HELD** (`657` F-b) — see {@link send}.
      // ⚑ **The latch keeps most senders out of this window**: `queueAs` reads a latched
      // conversation as busy, so a reply or a `message_agent` waits behind the replacement. ⚠️ What
      // can still win is a door that does not ask `queueAs` first — a person's own plain send or
      // go-ahead from another window. ⛔ **Then the words are held like any queued message**, and go
      // at that turn's end with whatever else is held (D-027).
      if (!(error instanceof TurnInProgress)) throw error
      await this.host.queueAs(
        session.id,
        text,
        by,
        attachments,
        'work',
        facts,
        WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
        'after-a-lost-race',
      )
      return
    }
    // ⚠️ **Was missing, and 077 is when it started to matter.** This path starts a turn, and a turn
    // is where a queued model/effort/plan/approval change is adopted (034, 076) — so without this
    // the header kept promising "from your next message" through the very message that took it.
    //
    // Not "unreachable" before 077, which is what this comment said first (corrected in review):
    // `runtime-host.test.ts` has called this method directly since 074, and the renderer store
    // routed a busy `send` here. What was unreachable was the INTERACTIVE path — the composer
    // refused to send while a turn ran — so no user could reach it, and nobody noticed.
    this.host.publishStateIfChanged(session)
    try {
      this.host.publishOurs(session, turn, undefined, moveHandoff, personalHandover)
    } catch (error) {
      this.host.forgetReplyHandoff(moveHandoff)
      // As in sendAs: the provider has the words, so a failed record is the record's own.
      if (!(error instanceof RecordWriteFailed)) throw error
      return
    }
    handover.noteInputRecorded?.()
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
     * 🔴 **{@link TurnFacts}, minus the two a caller may not state** (414, from 406 and 413) — the
     * same type {@link send} takes since `670`: {@link FactsAQueueCarries}.
     *
     * ⛔ **They have to be on THIS method and not only on `send`, because the branch a busy parent
     * takes never reaches `send`**: they are held on the mailbox entry and put on the turn at the
     * flush. ⚑ {@link TurnFacts.report} is `406`'s, {@link TurnFacts.carriedFor} is `413`'s.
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
      this.host.queueAs(to, text, by, attachments, kind, facts, says, 'as-it-finds-it', onAStop)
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
