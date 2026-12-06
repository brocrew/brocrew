import { rememberJoinedAppTurnEnding } from '../turn-ending-ownership'
import type { SessionStatus } from '@brobot2/shared'
import type { ProviderTurnFailure, RuntimeEvent, TurnLimit } from '../events'
import type { SessionRef } from '../session-ref'
import { TURN_REFUSED, TurnInProgress } from '../turn-in-progress'
import { providerTurnEnding } from './provider-turn-ending'
import { endingMarksOf, type RefusedLoginSaid, type TrackedTurn } from './turn-record'

export type { RefusedLoginSaid }

/**
 * The single session/turn state machine shared by Fake and both adapters; the sole authority on lifecycle ordering.
 *
 *  - `working` is emitted for every accepted turn that nothing is waiting on the user for; a turn
 *    accepted while a card is open stays `waiting_permission` and reaches `working` when it is answered.
 *  - a non-interrupted terminal `turn` is immediately followed by `idle`, unless a card is still
 *    open; then `idle` arrives when the card is answered.
 *  - a recoverable turn failure is ordered `error -> turn:'failed' -> status:'idle'`.
 *  - interrupt state is per turn, so overlapping sends cannot clear or misclassify another turn.
 *    It does not reclassify the provider's own terminal; it only decides the word of endings this
 *    machine writes itself, which are marked `wordOf: 'this-app'`.
 *  - after `closed` or `errored` the machine is frozen: late provider signals cannot mutate it.
 *
 * Content events are emitted by the handles; this machine owns `session`, `turn` and every `status`.
 *
 * Status is derived from three facts (session state, a turn open, anything waiting on the user)
 * with one writer: separate wait leases or stored statuses can latch `working` after the activity
 * ended, and a dropped provider terminal must not strand it.
 *
 * A terminal belongs to the work that earned it: attributing every provider terminal to whatever
 * turn is open would charge an interrupted turn's late result to its replacement. So the machine
 * tracks three kinds of provider work, each ended by exactly one terminal: a held turn, an unbidden
 * burst, and work it ended itself and is still owed a terminal for. {@link completeTurn} pays them
 * in that order.
 */
export type SessionState = 'unstarted' | 'starting' | 'active' | 'closing' | 'closed' | 'errored'

/** How the PROVIDER says a turn ended, recorded as said. */
export type TurnOutcome = 'completed' | 'failed' | 'interrupted'

export class SessionMachine {
  private _state: SessionState = 'unstarted'
  private turn: TrackedTurn | null = null
  private turnCounter = 0
  private waits = 0
  /** The provider is producing content with no turn of ours behind it. See {@link noteProviderWork}. */
  private unbidden = false
  /** A stop was asked of the {@link unbidden} burst; a fault that ends it first says `interrupted`. */
  private stopAskedOfTheBurst = false
  /** Commands a stop of the burst ended; said on its ending, or taken by a turn that joins it. */
  private readonly burstEndedCommands: string[] = []
  /** This session ended because its provider refused the login it was launched with. */
  private endedOnARefusedLogin = false
  /** ...and that login was an API key a person saved. */
  private endedOnARefusedKey = false
  /**
   * We ended provider work ourselves and the provider still owes it a terminal, with no turn open to charge it to.
   * Attribution only: the next turn takes it, an unsent turn returns it, the provider's terminal retires it.
   */
  private foreignTerminal = false
  /** The last `status` actually emitted — so a derivation that has not changed says nothing. */
  private published: SessionStatus | null = null

  /**
   * True while this machine is delivering an event of its own; see {@link say}. It cannot be
   * removed as "defensive".
   */
  private speaking = false

  constructor(private readonly emit: (event: RuntimeEvent) => void) {}

  /**
   * Emit one event, marked as ours while it is being delivered.
   *
   * `emit` re-enters this class when the coalescer flushes old deltas before a terminal. Those
   * deltas predate the boundary, so treating them as new work would latch a burst and leave the
   * session working after its terminal.
   */
  private say(event: RuntimeEvent, ended?: TrackedTurn | null): void {
    const wasSpeaking = this.speaking
    this.speaking = true
    try {
      const marked = this.withWhatTheBurstsStopEnded(event)
      if (marked.type === 'turn' && ended?.joinedABurst) rememberJoinedAppTurnEnding(marked)
      this.emit(marked)
    } finally {
      this.speaking = wasSpeaking
    }
  }

  /**
   * A burst's ending carries the commands a stop of it ended, added here so no ending path can
   * leave them out. A turn that joined the burst took them already.
   */
  private withWhatTheBurstsStopEnded(event: RuntimeEvent): RuntimeEvent {
    if (event.type !== 'turn' || event.startedBy !== 'the-provider') return event
    if (event.endedCommands !== undefined || this.burstEndedCommands.length === 0) return event
    return { ...event, endedCommands: this.burstEndedCommands.splice(0) }
  }

  get state(): SessionState {
    return this._state
  }

  /** `closed` or `errored` — no further lifecycle events will be emitted. */
  get isTerminal(): boolean {
    return this._state === 'closed' || this._state === 'errored'
  }

  get hasActiveTurn(): boolean {
    return this.turn !== null
  }

  /**
   * Whether the provider's MAIN agent is doing anything: a turn we hold or an unbidden burst.
   * A background sub-agent is not. This is the predicate Stop needs; `hasActiveTurn` is not,
   * since Stop would do nothing during a burst.
   */
  get hasProviderWork(): boolean {
    return this.turn !== null || this.unbidden
  }

  get activeTurnId(): number | null {
    return this.turn?.id ?? null
  }

  /** How many requests are waiting on the user. For tests and diagnostics. */
  get waiting(): number {
    return this.waits
  }

  /** `start()`/`resume()` was called; the provider handshake is in flight. */
  markStarting(): void {
    if (this._state === 'unstarted') this._state = 'starting'
  }

  /**
   * The provider confirmed the session. Emits the `session` event and then syncs.
   *
   * A turn opened before the handshake already published `working`, so `session` may follow a
   * status; sync republishes nothing unchanged. A ready session with no turn gets its `idle` here.
   */
  sessionStarted(ref: SessionRef, opening: 'started' | 'resumed'): void {
    if (this.isTerminal || this._state === 'active') return
    this._state = 'active'
    this.say({ type: 'session', state: opening, ref })
    this.sync()
  }

  /** Whether this session takes turns at all; shared with {@link refusedTurn} so the two cannot disagree. */
  private get acceptsTurns(): boolean {
    return this._state === 'active' || this._state === 'starting'
  }

  /**
   * Why {@link beginTurn} just answered `null`, as a thrown value.
   *
   * Ask it in the same synchronous statement as the `null`. The state is asked first: a closing
   * session may still hold its turn but will not take this send, and calling it busy would make
   * callers retry against a conversation that is going away.
   *
   * @returns {@link TurnInProgress} when the session takes turns and one is already held; otherwise
   *   a plain `Error` carrying the same {@link TURN_REFUSED} text every adapter has always thrown.
   */
  refusedTurn(): Error {
    if (!this.acceptsTurns) return new Error(TURN_REFUSED)
    if (this.turn) return new TurnInProgress()
    return new Error(TURN_REFUSED)
  }

  /**
   * Accept a new turn. Returns its id, or `null` if it must be rejected
   * (session closing/closed/errored, or a turn is already active — one tracked
   * turn at this layer, so overlapping sends are rejected). {@link refusedTurn} says which.
   *
   * Publishes `working` when nothing is waiting on the user, even when this turn triggered the
   * handshake. Publishes nothing when a card is open: `waiting_permission` is still what the
   * session is doing, and `working` over it would disarm the stall watchdog.
   */
  beginTurn(): number | null {
    if (!this.acceptsTurns) return null
    if (this.turn) return null
    const id = ++this.turnCounter
    // A held turn supersedes an inferred burst, and both obligations become one debt on this turn;
    // otherwise the burst would be paid first and this turn's own terminal spent on it.
    const joinedABurst = this.unbidden
    this.turn = {
      id,
      // A stop already asked of the burst is this turn's: it is the same loop.
      interruptRequested: this.stopAskedOfTheBurst,
      absorbsForeignTerminal: this.foreignTerminal || this.unbidden,
      joinedABurst,
      // What a stop of the burst it joins ended is this turn's to say.
      endedCommands: joinedABurst ? this.burstEndedCommands.splice(0) : [],
    }
    this.foreignTerminal = false
    // A message that joins a burst joins its turn: the CLI folds it into the running loop, whose
    // `result` ends both. So the burst writes no ending; this turn's carries `startedBy`.
    this.endBurst()
    this.sync()
    return id
  }

  /**
   * The MAIN agent produced content (a delta, message, thought or tool call); adapters call this
   * for the events that prove its model is running.
   *
   * A sub-agent's content is not the main agent's: its events carry `parentToolCallId` and never
   * reach here, because it writes no `result` of its own to the parent's stream and the burst
   * would never end. `activity` is deliberately not provider work: it often arrives with no turn
   * open and has no ending of its own, so latching a status on it would leave a stale `working`.
   *
   * A burst ends with one provider terminal, like a turn; {@link completeTurn} unlatches it.
   *
   *
   * @param kind the event that proved it. Only `tool_result` is read; omitted, the content is
   *   treated as the model's own output.
   */
  noteProviderWork(kind?: RuntimeEvent['type']): void {
    if (this.isTerminal || this._state === 'closing') return
    // Content flushed by our own announcement is older than the announcement (see {@link say});
    // counting it would keep a turn that merely streamed text from reaching `idle`.
    if (this.speaking) return
    if (this.turn) {
      // A tool coming back is not the provider moving on: after Stop then send, the stopped call's
      // `tool_result` would retire the debt and the stopped turn's `result` would then close the
      // replacement. A result is this turn's only after its own `tool_call`, so while the debt
      // stands every result is the stopped work's.
      if (kind === 'tool_result' && this.turn.absorbsForeignTerminal) return
      // Proof the provider moved on to this turn: the terminal it owed can no longer arrive first,
      // so honouring the debt would swallow the wrong one.
      this.turn.absorbsForeignTerminal = false
      return
    }
    // The tail of work we already ended is not new work. Its terminal is still coming and is spoken
    // for; calling it a fresh burst would leave a `working` for a second terminal nobody owes.
    if (this.foreignTerminal) return
    if (this.unbidden) return
    this.unbidden = true
    // The burst is a turn started by the provider, written before its first content so that content
    // lands in it; every path that ends it writes a `turn` row marked `startedBy`.
    this.say({ type: 'provider_turn' })
    this.sync()
  }

  /**
   * Mark the active turn interrupt-requested (interrupt(), or a `cancel` decision).
   *
   * Every Cancel door latches, so "Cancel, then the stream dies" reads `interrupted`, not `failed`.
   * The latch does not rename the provider's word; it only decides the word of endings this machine
   * writes itself ({@link failTurn}, a fatal error). {@link forceEnd} sets it itself.
   */
  requestInterrupt(): void {
    if (this.turn) this.turn.interruptRequested = true
    else if (this.unbidden) this.stopAskedOfTheBurst = true
  }

  /**
   * A stop of turn `of` (or of the burst) ended these commands, so its ending says which. Only while
   * that turn or burst is still open: a late pass must not say them on the next turn's ending.
   */
  noteWhatTheStopEnded(of: number | 'the-burst', toolCallIds: readonly string[]): void {
    const into =
      of === 'the-burst'
        ? this.turn === null && this.unbidden
          ? this.burstEndedCommands
          : null
        : this.turn !== null && this.turn.id === of
          ? this.turn.endedCommands
          : null
    if (into === null) return
    for (const id of toolCallIds) {
      if (!into.includes(id)) into.push(id)
    }
  }

  /** The id of the open turn, for an adapter noting what its stop ended. */
  get openTurnId(): number | null {
    return this.turn?.id ?? null
  }

  /** Whether the open turn or burst was asked to stop: work opened since then was not. */
  get stopAskedOfTheOpenWork(): boolean {
    return this.turn?.interruptRequested ?? this.stopAskedOfTheBurst
  }

  /** The burst is over, whoever ended it; whether a stop was asked of it. */
  private endBurst(): boolean {
    const stopAsked = this.stopAskedOfTheBurst
    this.unbidden = false
    this.stopAskedOfTheBurst = false
    return stopAsked
  }

  /**
   * Terminalize the active turn in the provider's own word and emit the ordered terminal events.
   * No-op once frozen.
   *
   * `interrupted` here means the provider said so; an interrupt ask is recorded beside the turn by
   * whoever asked, never by rewriting a completed turn.
   *
   * A provider result with no active turn (a background workflow can have closed it) is handled in
   * silence, without `sync()`: no turn means no boundary to announce, and a `sync()` could publish
   * `idle` during teardown, after {@link abandonWait} moved the count without publishing. Status is
   * derived, so the dropped terminal leaves nothing stale.
   */
  completeTurn(
    providerOutcome: TurnOutcome,
    errorMessage?: string,
    /** The usage limit a `failed` turn ended on, when its provider said so. */
    limit?: TurnLimit,
    /**
     * Whose ending this terminal is, when the adapter can tell (Claude's `result` echoes the uuid
     * of the message it answers).
     *  - `'the-open-turn'` - it answers the open turn's own message: that turn ends, whatever debt stood.
     *  - `'not-the-open-turn'` - it answers no message of the open turn's: it pays a debt or ends a
     *    burst and never ends the open turn (a resumed CLI first ends a loop of its own with an
     *    empty result, which must not end our turn before the model ran).
     *  - absent - this machine's own attribution, as for Codex and the double.
     */
    whose?: 'the-open-turn' | 'not-the-open-turn',
    /**
     * A `failed` turn the provider failed on the login it was launched with, said on the turn's own
     * terminal (Codex's `unauthorized`), or because it would not bill the account. Claude's arrives
     * as a fatal error instead ({@link fatalAfterReportedError}).
     */
    refused?: RefusedLoginSaid,
    providerFailure?: ProviderTurnFailure,
  ): boolean {
    if (this.isTerminal) return false
    if (whose === 'the-open-turn' && this.turn) this.turn.absorbsForeignTerminal = false
    if (whose === 'not-the-open-turn' && this.turn && !this.turn.absorbsForeignTerminal) {
      // A loop the provider ran for itself inside our turn: its ending is not this turn's, and our
      // message is answered next.
      return false
    }
    // Oldest obligation first: each of the three ends with one terminal, and this order stops one
    // piece of work's ending being spent on another's.
    if (this.unbidden) {
      // The burst's own ending, as a `turn` row marked `startedBy`.
      this.endBurst()
      for (const event of providerTurnEnding(
        providerOutcome,
        errorMessage,
        limit,
        { startedBy: 'the-provider' },
        refused,
        providerFailure,
      ))
        this.say(event)
      this.sync()
      return true
    }
    if (!this.turn) {
      // Silent, and it retires a debt with nothing left to protect: the aborted work's terminal landed.
      this.foreignTerminal = false
      return false
    }
    if (this.turn.absorbsForeignTerminal) {
      // This terminal belongs to the work we ended ourselves, not the turn now open; otherwise the
      // replacement would be recorded `failed` with the aborted turn's error as its reason.
      this.turn.absorbsForeignTerminal = false
      return false
    }
    const ended = this.takeTurn()
    for (const event of providerTurnEnding(
      providerOutcome,
      errorMessage,
      limit,
      endingMarksOf(ended),
      refused,
      providerFailure,
    ))
      this.say(event, ended)
    this.sync()
    return true
  }

  /**
   * Fail the active turn because WE could not run it (a refused queued setting, a rejected `turn/start`).
   *
   * It is not {@link completeTurn}, which is about the provider's terminal: a turn opened by
   * `sendInterrupting` inherits the stopped turn's debt, so routing a turn the provider never began
   * through it would absorb its own terminal and leave it open forever with the composer locked.
   *
   * A turn that was never sent returns any outstanding ending it inherited from older work.
   */
  failTurn(
    message: string,
    /**
     * The message never left this app (Claude's settings, applied before the push), so a burst it
     * was to join runs on. Only the caller knows: Codex answers `turn/start` after the host recorded
     * the message as sent.
     */
    said: { readonly neverSent?: true; readonly providerFailure?: ProviderTurnFailure } = {},
  ): void {
    if (this.isTerminal || !this.turn) return
    const interrupted = this.turn.interruptRequested
    const ended = this.takeTurn()
    if (ended?.joinedABurst === true && !interrupted && said.neverSent === true) {
      // The message never reached the provider and the burst it was to join runs on: the reason is
      // said, and the burst is the provider's again, its row still open.
      this.say({ type: 'error', message, fatal: false })
      this.unbidden = true
      this.burstEndedCommands.push(...ended.endedCommands)
      this.sync()
      return
    }
    this.foreignTerminal = said.neverSent === true && ended?.absorbsForeignTerminal === true
    // The word is this machine's: the provider never began the turn.
    if (interrupted) {
      this.say(
        { type: 'turn', state: 'interrupted', wordOf: 'this-app', ...endingMarksOf(ended) },
        ended,
      )
    } else {
      this.say({ type: 'error', message, fatal: false })
      this.say(
        {
          type: 'turn',
          state: 'failed',
          wordOf: 'this-app',
          ...(said.providerFailure === undefined ? {} : { providerFailure: said.providerFailure }),
          ...endingMarksOf(ended),
        },
        ended,
      )
    }
    this.sync()
  }

  /**
   * End what the provider is doing, ahead of the provider: a turn, or work no turn was opened for.
   * Used by `interrupt()` and `close()`.
   *
   * The provider's terminal is still on its way and is already spent, so the debt absorbs it unread;
   * `wordOf: 'this-app'` is then the only record of who ended the work. A burst ends as an
   * `interrupted` turn marked `startedBy`. It returns nothing: `hasProviderWork` says whether there
   * is anything to end, and adapters ask it first.
   *
   * @param expectTerminal whether the provider was actually asked to stop and so still owes a
   * terminal. Codex passes `false` for work outside a thread turn, which has no address on its
   * protocol so no RPC is sent; recording a debt nobody was asked to pay would mute
   * {@link noteProviderWork} until the user's next message.
   */
  forceEnd(expectTerminal = true): void {
    if (this.isTerminal) return
    if (this.turn) {
      this.turn.interruptRequested = true
      const ended = this.takeTurn()
      this.say(
        { type: 'turn', state: 'interrupted', wordOf: 'this-app', ...endingMarksOf(ended) },
        ended,
      )
      this.foreignTerminal = expectTerminal
      this.sync()
      return
    }
    if (!this.unbidden) return
    this.endBurst()
    this.say({ type: 'turn', state: 'interrupted', wordOf: 'this-app', startedBy: 'the-provider' })
    // The burst's terminal is still coming, and the next turn opened is the one it could land on —
    // the same debt a stopped turn leaves, for the same reason.
    this.foreignTerminal = expectTerminal
    this.sync()
  }

  /**
   * A fatal, session-terminating error (e.g. the provider process died). Emits
   * `error{fatal:true}`, then — if a turn was active (including one blocked on a
   * permission/user-input wait) — **exactly one terminal `turn`** so the active
   * turn is never left dangling, then
   * `status:'errored'` and freezes the machine. The terminal turn is `interrupted`
   * if an interrupt was requested, else `failed`, and marked `wordOf: 'this-app'`: the
   * provider died rather than ending the turn. Distinct from a recoverable turn failure
   * ({@link completeTurn}).
   */
  fatalError(message: string, endedByItsAdapter = false): void {
    if (this.isTerminal) return
    // The freeze is taken before the error is emitted: `emit` is caller-supplied, and a caller
    // re-entering from it would otherwise get a second fatal error past an open guard.
    this._state = 'errored'
    // The turn is cleared before the error is emitted: otherwise `hasActiveTurn` would be true while
    // the fatal error is delivered, and the event that ends the turn would re-arm the stall watchdog.
    const endedTurn = this.takeTurn()
    this.say({
      type: 'error',
      message,
      fatal: true,
      ...(endedByItsAdapter ? { endedByItsAdapter: true as const } : {}),
    })
    this.terminalizeErrored(endedTurn)
  }

  /**
   * The same terminalization {@link fatalError} performs, for a fatal error the caller has already emitted.
   *
   * Routing it back through {@link fatalError} would put the same failure in the transcript twice,
   * as the provider said it and as we paraphrased it. Otherwise identical: exactly one terminal
   * `turn` for an active turn, `failed` rather than `completed` (the SDK sends `result: success`
   * after an authentication failure).
   *
   * `loginRefused`: the reported error was the provider refusing the login this session was
   * launched with, and the turn it ends says so; `onAKey` says that login was a saved API key.
   */
  fatalAfterReportedError(said: RefusedLoginSaid = {}): void {
    if (this.isTerminal) return
    this._state = 'errored'
    this.endedOnARefusedLogin = said.loginRefused === true
    this.endedOnARefusedKey = said.loginRefused === true && said.onAKey === true
    this.terminalizeErrored(this.takeTurn(), said)
  }

  /**
   * Note a request that is about to await the user.
   *
   * ONE count across every broker an adapter holds: two open cards and one answered is still a
   * session waiting on the user, so the status publishes on the 0 → 1 and 1 → 0 EDGES rather than
   * on every call.
   */
  beginWait(): void {
    this.waits += 1
    this.sync()
  }

  /**
   * Note a request that has been answered.
   *
   * Below zero is a no-op rather than an error: an adapter that released twice would be a bug, but
   * a negative count would make the NEXT card fail to publish `waiting_permission` — trading a
   * duplicated status for a silently unblocked one, which is the worse of the two.
   */
  endWait(): void {
    if (this.waits === 0) return
    this.waits -= 1
    this.sync()
  }

  /**
   * Give the slot back without re-publishing: the exit taken when the session is shutting down
   * under an open card.
   *
   * Not publishing is the point; the decrement is bookkeeping so `waiting` stays accurate. Do not
   * "fix" it with {@link endWait}: a `working` on the way out would re-arm the stall watchdog and
   * rewrite the durable status of an ending session.
   */
  abandonWait(): void {
    if (this.waits > 0) this.waits -= 1
  }

  /**
   * Detach the active turn so nothing can read it as still live.
   *
   * It deliberately does NOT clear the wait count: clearing it would publish `idle` while a card is
   * still unanswered, and the host flushes the queued message on that event, sending it past the open
   * card. A card open at a terminal keeps the session on `waiting_permission`; `idle` arrives when it
   * is answered.
   */
  private takeTurn(): TrackedTurn | null {
    const turn = this.turn
    this.turn = null
    return turn
  }

  /**
   * The terminal half both fatal paths share: at most one terminal `turn`, then `errored`.
   *
   * The word is this machine's and is marked, since no provider ended the turn; after a Cancel it is `interrupted`.
   */
  private terminalizeErrored(
    endedTurn: TrackedTurn | null,
    /** Said on a `failed` turn only: an asked stop is the turn's word. */
    said: RefusedLoginSaid = {},
  ): void {
    if (endedTurn) {
      this.say(
        {
          type: 'turn',
          state: endedTurn.interruptRequested ? 'interrupted' : 'failed',
          wordOf: 'this-app',
          ...(!endedTurn.interruptRequested && said.loginRefused === true
            ? { loginRefused: true }
            : {}),
          ...(!endedTurn.interruptRequested && this.endedOnARefusedKey ? { onAKey: true } : {}),
          ...endingMarksOf(endedTurn),
        },
        endedTurn,
      )
    } else if (this.unbidden) {
      // A burst the fault ended ends as a turn too: `interrupted` when a stop was asked of it first.
      const stopAsked = this.endBurst()
      this.say({
        type: 'turn',
        state: stopAsked ? 'interrupted' : 'failed',
        wordOf: 'this-app',
        startedBy: 'the-provider',
        ...(!stopAsked && said.loginRefused === true ? { loginRefused: true } : {}),
        ...(!stopAsked && this.endedOnARefusedKey ? { onAKey: true } : {}),
      })
    }
    this.sync()
  }

  /**
   * Enter `closing`: new sends/turns are rejected from here. Returns false if the
   * machine is already closing/terminal. This only sets the state; teardown is not done here.
   */
  beginClose(): boolean {
    if (this.isTerminal || this._state === 'closing') return false
    this._state = 'closing'
    return true
  }

  /**
   * Emit the sole terminal `session:'ended'` + `status:'ended'` and freeze.
   * No-op if already `closed`; an `errored` session stays errored (no `ended`).
   *
   * `ref` is `null` when the session never reached a validated provider ref (closing before
   * Claude's first-turn init, or a Codex handshake that never confirmed). Then NO `session:'ended'`
   * is emitted, as there is no honest ref to carry; only `status:'ended'` + freeze. A Claude launch
   * closed before its init passes the id it launched with, which the CLI's own transcript names.
   */
  closeSession(ref: SessionRef | null): void {
    if (this._state === 'closed' || this._state === 'errored') return
    this._state = 'closed'
    this.takeTurn()
    if (ref) this.say({ type: 'session', state: 'ended', ref })
    this.sync()
  }

  /**
   * The status these facts add up to, or `null` when there is nothing honest to say yet.
   *
   * The order of the questions is the contract: a terminal session outranks everything, and a wait
   * outranks a turn, so a session blocked on an answer is told apart from one merely working.
   *
   * `working` means the provider's MAIN agent is doing something: wider than "a turn is open" (an
   * unbidden burst counts, or Idle would show beside a visibly working agent) and narrower than
   * "the provider is doing something" (a background sub-agent is not). It does not imply the user
   * started it, only that something runs and can be stopped, which holds because {@link forceEnd}
   * makes Stop work outside a turn.
   */
  private derive(): SessionStatus | null {
    if (this._state === 'errored') return 'errored'
    if (this._state === 'closed') return 'ended'
    // A wait is announced even before the handshake: an open card is a fact about the user, not the
    // provider ref, and hiding it would leave a session silently blocked on a question.
    //
    // Except once teardown has begun: open cards are safe-declined then, and counting them would hold
    // a closing session on `waiting_permission` through its own terminal, losing the middle of
    // `turn -> idle -> ended`. It checks `_state`, not the count, whose continuations arrive later.
    if (this.waits > 0 && this._state !== 'closing') return 'waiting_permission'
    if (this._state === 'unstarted') return null
    // A turn this machine holds is `working`, handshake or not: deferring it would publish `working`
    // after the work. `activity` is still not evidence: a stale one must not promote an idle session.
    if (this.turn || this.unbidden) return 'working'
    // A burst a close cut ends on its own `turn` row ({@link forceEnd}), keeping `turn -> idle -> ended`.
    return 'idle'
  }

  /** Publish the derived status, and only when it is not the one already out there. */
  private sync(): void {
    const next = this.derive()
    if (next === null || next === this.published) return
    this.published = next
    this.say({
      type: 'status',
      state: next,
      // The terminal status of a session a refused login ended says so.
      ...(next === 'errored' && this.endedOnARefusedLogin ? { loginRefused: true } : {}),
      ...(next === 'errored' && this.endedOnARefusedKey ? { onAKey: true } : {}),
    })
  }
}
