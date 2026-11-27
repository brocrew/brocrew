import {
  type Caller,
  aPersonTypedIt,
  type RuntimeEventSink,
  mayControl,
  callerName,
  mayCommand,
  mayAnswerAsAHuman,
} from '../conversation-caller'
import type { HostedSession } from './hosted-session'
import { type SessionSlot, onItsWayOut } from './session-slot'
import { SessionStillStarting, SessionUnavailable } from '../session-unavailable'
import { ownerName } from './whose-words'
import { REQUEST_IS_OPEN, permissionShaped } from '../../../shared/questions'
import type { ProviderAnswerAck } from '../../../shared/runtime-ipc'
import { NO_LONGER_WAITING } from './server-requests'
import type { RequestOnlyAPersonCanSettle } from '../../../shared/question-contracts'
import type { PieceRow } from '../../../shared/task-contracts'
import type { SessionStore } from '../../db/session-store'

/** What CallerGates reaches in RuntimeHost, each read only when called. */
interface CallerGatesHost {
  slots(): ReadonlyMap<string, SessionSlot>
  commandedNow(target: { readonly ownerId: string | null; readonly commandedBy: string | null }): {
    readonly ownerId: string | null
    readonly commandedBy: string | null
  }
  refusalTranslated(error: unknown, refused?: string): unknown
  thePieceItIsOnFor(service: string, by: Caller): PieceRow | null
  withinMessagingReach(sessionId: string, by: Caller, me?: string | null): boolean
}

type CallerGatesDeps = { readonly store: Pick<SessionStore, 'routedRequestsOf'> }

/** Whether a caller may control, command, message or answer a conversation, and its live session. */
export class CallerGates {
  constructor(
    private readonly readDeps: () => CallerGatesDeps,
    private readonly host: CallerGatesHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): CallerGatesDeps {
    return this.readDeps()
  }

  /**
   * The live session behind an id — **for a caller entitled to it** (203, from 195 H1).
   *
   * ⛔ **`by` is required, and that is the fix rather than an ornament on it.** Every control verb
   * on this host reaches its session through this function or one of its two siblings, so a caller
   * parameter here is a caller parameter on all of them, checked in one place; and a verb added
   * later cannot compile without saying who is asking. The alternative considered and rejected was
   * a list of "these commands are controls" at the IPC door — one more statement of one rule, in the
   * shape this repository has repeatedly paid for, and blind to any door but that one.
   *
   * ⚠️ **This is the STRICT one, and 340 left it strict on purpose.** It asks {@link mayControl} —
   * *"is this yours"* — and it is what a verb gets by being written the way every other verb is
   * written. The two entitlements either side of it are named at the call site:
   * {@link requireToCommand} for the verbs an agent that spawned a session may drive it with,
   * {@link requireToMessage} for the two that put WORDS in one (`431`), and
   * {@link requireToAnswer} for the two that answer for a person. ⛔ **The default had to be
   * this one.** Widening `require` and taking the widening back inside the answer verbs would have
   * made every verb added afterwards commandable by not thinking about it.
   *
   * ⚠️ **Ownership is checked BEFORE the phase**, so a foreign caller gets the same answer whether
   * the session is starting or live. Ordered the other way, *"session is still starting"* would be a
   * timing oracle over somebody else's conversation.
   *
   * ⚠️ **And it is checked AFTER "unknown session", which is a disclosure and a deliberate one.** A
   * caller that holds an id already knows the conversation exists — `listLibrary` and {@link look}
   * answer for every recorded session by design (064: reading is not controlling). Refusing to say
   * whether a session is *live* would buy nothing and would make an honest "unknown session" for a
   * typo indistinguishable from a refusal.
   */
  require(sessionId: string, by: Caller): HostedSession {
    return this.sessionFor(sessionId, (slot) => this.assertMayControl(slot, by))
  }

  /**
   * 🔴 **The live session behind an id, for a caller entitled to DRIVE it** (340).
   *
   * ⛔ **The five verbs that reach this question are the five spellings of one gesture**: `send`,
   * `sendInterrupting`, `queueMessage`, `cancelQueuedMessage` and `interrupt` — give this session
   * work now, give it work interrupting what it is doing, give it work for when it is free, take
   * back the work not started yet, stop what it is doing. ⚠️ Splitting them would make *"may this
   * agent drive this session"* depend on whether the session happened to be busy when it was asked.
   *
   * ⚑ **Since `431` two of the five arrive through {@link requireToMessage} rather than through
   * this method** — `send` and `queueMessage`, which are the two spellings of *put these words in
   * that conversation*. ⛔ **The gesture is still one and the question is still one**: that gate
   * asks `mayCommand` as its own second clause and adds a third for the grant, so nothing on this
   * list got a NARROWER question and three of them got no new one at all.
   *
   * ⛔ **And nothing else reaches through it, which is the safety property.** `close`,
   * `setApprovalMode`, `setSessionSetting`, `endPlanMode`, `refreshConfig`, `stopBackgroundWork`
   * and the three child verbs still call {@link require}, so a commander cannot end a conversation,
   * cannot change what it is allowed to do, and cannot reconfigure it. ⚑ **A verb added tomorrow
   * gets the strict question by writing the name every other verb writes** — the widening is opt-in,
   * spelled at the call site, and a reviewer sees it as a different word rather than as a different
   * argument to the same word.
   *
   * 🔴 **`setApprovalMode` is the one worth naming out loud.** A commander that could set a session
   * to `auto` would have answered every permission prompt it will ever raise, in advance — the
   * defect {@link mayAnswerAsAHuman} exists to prevent, reached one move earlier. It is not on this
   * list and there is a test that presses it.
   */
  requireToCommand(sessionId: string, by: Caller): HostedSession {
    return this.sessionFor(sessionId, (slot) => this.assertMayCommand(slot, by))
  }

  /**
   * 🔴 **The live session behind an id, for a caller entitled to SEND IT SOMETHING** (431 ·
   * criterion 6).
   *
   * ⛔ **TWO verbs ask this and they are the two spellings of one act** — `send` and
   * {@link queueMessage}, *put these words into that conversation, now or when it is free*. ⚑ They
   * are also the only two whose single capability question is `'message'`, and `queueMessage`
   * DELEGATES to `send` on the idle path, so a gate at one of them and not the other refuses the
   * caller the other just admitted. ⚠️ That was measured rather than reasoned: the first run of
   * `a-message-that-crosses-a-project.test.ts` failed on eight of eleven tests, at exactly that line.
   *
   * ⛔ **Its siblings on {@link requireToCommand} — {@link replyToParent}, `sendInterrupting`,
   * `cancelQueuedMessage` and `interrupt` — are untouched, and so is {@link interruptAgent}'s own
   * `mayCommand` line.** ⚠️ **The two READERS are no longer among them**: `433` moved
   * {@link agentsVisibleTo} and {@link agentCard} onto this method's own question. `sendInterrupting` asks `'message'` too and is deliberately NOT here: it asks
   * `'interrupt'` as well, and *"cut into a conversation in another project"* is the act HO-006 §4.3
   * made a capability of its own. ⚑ **A reviewer sees this as a different word rather than as a
   * different argument to the same word**, which is exactly what `requireToCommand`'s own docblock
   * asks of a widening.
   *
   * ⚠️ **`cancelQueuedMessage` is deliberately NOT on this one, and it is worth saying out loud.**
   * Nothing on any agent toolset reaches it today, so an identity admitted here can hold a message
   * in a conversation it could not take back if that verb were published — which is a note for the
   * dispatch that publishes it, not a hole this one opened.
   */
  requireToMessage(sessionId: string, by: Caller, messageAct?: string): HostedSession {
    return this.sessionFor(sessionId, (slot) => {
      if (messageAct === undefined) this.assertMayMessage(slot, by)
    })
  }

  /**
   * 🔴 **The live session behind an id, for a caller entitled to answer FOR A PERSON** (340 §2).
   *
   * ⛔ **Two verbs, and they are the two that leave the state 336 named `waitingForAHuman`**:
   * `respondPermission` decides what the agent is allowed to do, and `respondUserInput` answers the
   * model's own card — which for Claude includes the plan approval that ends plan mode (and, until `728`, lowered the read-only floor)
   * (150). Both are decisions a person makes about what happens next, which is what makes them one
   * question rather than a permission and a message.
   *
   * ⚠️ **It is narrower than {@link require}, not wider**, and that direction is the whole of §2:
   * this is the only door in the class that {@link THE_APP_ITSELF} is turned away from.
   */
  requireToAnswer(sessionId: string, by: Caller, requestId: string): HostedSession {
    return this.sessionFor(sessionId, (slot) => this.assertMayAnswer(slot, by, requestId))
  }

  /**
   * The three questions every control verb asks of an id, in the one order they may be asked in.
   *
   * ⛔ **Extracted in 340 because there are now three entitlements and only one of them is new.**
   * The order below is a pair of rulings — ownership after *"unknown session"*, phase after
   * ownership — and both are argued in {@link require}'s docblock, where they were written when
   * there was one gate. ⚑ Three copies of them, one per entitlement, is 169 §1 exactly: a rule
   * spelled three times is a rule that drifts twice. **The gate is the parameter; nothing else is.**
   */
  sessionFor(sessionId: string, gate: (slot: SessionSlot) => void): HostedSession {
    const slot = this.host.slots().get(sessionId)
    if (!slot) throw new Error(`unknown session: ${sessionId}`)
    gate(slot)
    // A reserved-but-not-yet-registered session is a real state now (062), and saying "unknown"
    // for it would send whoever reads it looking for a session that had been lost rather than one
    // that has not opened yet.
    if (slot.session === null)
      throw new SessionStillStarting(`session is still starting: ${sessionId}`, onItsWayOut(slot))
    return slot.session
  }

  /** Person windows can command any conversation without changing its stream owner. */
  assertMayControl(slot: SessionSlot, by: Caller): void {
    if (
      (aPersonTypedIt(by) && (by as RuntimeEventSink).aPersonIsBehindIt === true) ||
      mayControl(slot, by)
    )
      return
    throw this.host.refusalTranslated(
      new SessionUnavailable(
        slot.ownerId === null ? 'held-by-nobody' : 'not-yours',
        `session ${slot.id} is held for ${ownerName(slot.ownerId)}, and ${callerName(by)} asked to control it`,
      ),
      'act on a session',
    )
  }

  /**
   * Refuse a work-giving gesture from a caller this conversation was neither given to nor given
   * over to (340).
   *
   * ⛔ **It borrows {@link assertMayControl}'s refusal rather than writing a second one**, and the
   * borrow is exact: `mayControl` is a strict subset of {@link mayCommand}, so a caller that fails
   * the wider question fails the narrower one too and the line below always throws. ⚑ What that buys
   * is that *"this conversation belongs to another window"* has one sentence and one diagnostic in
   * this file — a stranger is told the same thing whether it tried to send or to close.
   */
  private assertMayCommand(slot: SessionSlot, by: Caller): void {
    if (mayCommand(this.host.commandedNow(slot), by)) return
    this.assertMayControl(slot, by)
  }

  /**
   * Refuse words aimed at a conversation this caller may not reach (431).
   *
   * ⛔ **It borrows {@link assertMayControl}'s refusal for {@link assertMayCommand}'s reason, and
   * the borrow is still exact**: {@link withinMessagingReach} admits everything `mayCommand` admits,
   * so a caller that fails the wider question fails both narrower ones and the line below always
   * throws. ⚑ A stranger is told the same thing whether it tried to send, to message or to close.
   */
  assertMayMessage(slot: SessionSlot, by: Caller): void {
    if (this.host.withinMessagingReach(slot.id, by)) return
    // ⚑ The caller whose piece a service is on may send it words, while that piece is on.
    if (this.host.thePieceItIsOnFor(slot.id, by) !== null) return
    this.assertMayControl(slot, by)
  }

  /**
   * 🔴 **Refuse an answer from anything that is not the person this session stopped to ask**
   * (340 §2, HO-005 Q2).
   *
   * ⛔ **Two refusals, and collapsing them would make one of the two sentences a lie** — which is
   * the argument `session-unavailable.ts` already makes three times about three other codes. A
   * stranger gets `not-yours`, whose sentence says the conversation belongs to another window and
   * to go there: true of it, and the remedy. A COMMANDER is not a stranger — it may drive this
   * session, it may be an agent with no window at all, and there may be no window holding the
   * conversation to switch to — so `not-yours` would be false in both halves. It gets its own code,
   * which says what is actually true: this one is a person's to answer.
   *
   * ⚠️ **The order is refuse-narrowest-last.** `mayCommand` is asked only to tell the two refusals
   * apart, never to admit anybody: a caller that passes it and not {@link mayAnswerAsAHuman} still
   * falls to the throw below, and {@link THE_APP_ITSELF} passes `mayCommand` unconditionally and is
   * refused here for exactly that reason.
   */
  private assertMayAnswer(slot: SessionSlot, by: Caller, requestId: string): void {
    if (
      (aPersonTypedIt(by) && (by as RuntimeEventSink).aPersonIsBehindIt === true) ||
      this.aPersonAnswersWhereNobodyHolds(slot, requestId, by)
    )
      return
    if (mayAnswerAsAHuman(slot, by)) return
    if (!mayCommand(this.host.commandedNow(slot), by)) this.assertMayControl(slot, by)
    throw this.host.refusalTranslated(
      new SessionUnavailable(
        'a-person-must-answer',
        `session ${slot.id} is held for ${ownerName(slot.ownerId)}, and ${callerName(by)} asked ` +
          'to answer for a person',
      ),
      'answer for a person',
    )
  }

  /**
   * A person answers, from the queue, a request in a conversation no window holds — a helper an
   * agent started that nobody has opened — without taking it over. Only a request the ledger routed
   * to a person that is still open: the same rows the queue lists ({@link decisionsForAPerson}).
   */
  private aPersonAnswersWhereNobodyHolds(
    slot: SessionSlot,
    requestId: string,
    by: Caller,
  ): boolean {
    const request = this.aPersonsRequestNobodyHolds(slot, requestId, by)
    return request !== undefined && REQUEST_IS_OPEN[request.state]
  }

  /**
   * A press from the queue on a person's request in a conversation no window holds, after the
   * request closed — answered elsewhere, or over with its turn: refused in the words the provider
   * uses for a request it is no longer waiting on, rather than as a press nobody may make.
   */
  aPersonsAnswerComesTooLate(
    sessionId: string,
    requestId: string,
    by: Caller,
  ): ProviderAnswerAck | null {
    const slot = this.host.slots().get(sessionId)
    const request =
      slot === undefined ? undefined : this.aPersonsRequestNobodyHolds(slot, requestId, by)
    if (request === undefined || REQUEST_IS_OPEN[request.state]) return null
    return { outcome: 'refused', reason: NO_LONGER_WAITING, stillOpen: false }
  }

  /**
   * The request a window's person asks to answer, where it is a person's and no window holds it.
   * Never for the conversation's commander: whoever gives it work does not decide what it may do.
   */
  private aPersonsRequestNobodyHolds(
    slot: SessionSlot,
    requestId: string,
    by: Caller,
  ): RequestOnlyAPersonCanSettle | undefined {
    if (slot.ownerId !== null || !aPersonTypedIt(by)) return undefined
    if (mayCommand(this.host.commandedNow(slot), by)) return undefined
    return permissionShaped(this.deps.store.routedRequestsOf(slot.id))
      .filter((request) => request.requestId === requestId)
      .at(-1)
  }
}
