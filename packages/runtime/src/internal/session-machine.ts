import { rememberJoinedAppTurnEnding } from '../turn-ending-ownership'
import type { SessionStatus } from '@brobot2/shared'
import type { ProviderTurnFailure, RefusedOver, RuntimeEvent, TurnLimit } from '../events'
import type { SessionRef } from '../session-ref'
import { TURN_REFUSED, TurnInProgress } from '../turn-in-progress'
import { isProviderWork } from './provider-work'
import { providerTurnEnding } from './provider-turn-ending'
import type { StallWatchdog } from './stall-watchdog'
import { endingMarksOf, type RefusedLoginSaid, type TrackedTurn } from './turn-record'

export type { RefusedLoginSaid }

/**
 * Session/turn state machine shared by the fake runtime and both adapters.
 * Handles emit content; this machine writes `session`, `turn` and `status`.
 * Status is derived from the session state, the open turn or burst, and the wait count.
 * A provider terminal is charged to the work that earned it, not to whatever turn is
 * open, which would give a stopped turn's late result to its replacement.
 */
export type SessionState = 'unstarted' | 'starting' | 'active' | 'closing' | 'closed' | 'errored'

/** How the PROVIDER says a turn ended, recorded as said. */
export type TurnOutcome = 'completed' | 'failed' | 'interrupted'

export class SessionMachine {
  deliveredStatus: SessionStatus = 'idle'
  deliveredRef: SessionRef | null = null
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
  private endedOnARefusedLogin = false
  /** The refused login was a saved API key. */
  private endedOnARefusedKey = false
  /**
   * Provider work we ended ourselves still owes a terminal, and no turn is open to charge it to.
   * The next turn takes it, an unsent turn returns it, the provider's terminal retires it.
   */
  private foreignTerminal = false
  /** The last `status` actually emitted — so a derivation that has not changed says nothing. */
  private published: SessionStatus | null = null

  /** What the main agent said last, or that its answer is marked already. */
  private lastWords: { readonly messageId: string; readonly text: string } | 'marked' | null = null

  /** True while this machine delivers its own event; see {@link say}. */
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

  get waiting(): number {
    return this.waits
  }

  markStarting(): void {
    if (this._state === 'unstarted') this._state = 'starting'
  }

  /**
   * A turn or card opened during the handshake has already published a status, so `session`
   * can follow one.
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
   * Why beginTurn just returned null; call it right after. State is checked first: a closing
   * session can still hold its turn, and calling it busy would make callers retry against a
   * conversation that is going away.
   */
  refusedTurn(): Error {
    if (!this.acceptsTurns) return new Error(TURN_REFUSED)
    if (this.turn) return new TurnInProgress()
    return new Error(TURN_REFUSED)
  }

  /**
   * Returns null when the session does not take turns or one is already held.
   * Publishes nothing new while a card is open: `working` over `waiting_permission`
   * would arm the stall watchdog while the user is the one being waited on.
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
      endedCommands: joinedABurst ? this.burstEndedCommands.splice(0) : [],
    }
    this.foreignTerminal = false
    // What was said before this message is no answer to it.
    this.lastWords = null
    // A message that joins a burst joins its turn: the CLI folds it into the running loop, whose
    // `result` ends both. So the burst writes no ending; this turn's carries `startedBy`.
    this.endBurst()
    this.sync()
    return id
  }

  /**
   * The main agent produced content, so its model is running. isProviderWork leaves out
   * sub-agent events (`parentToolCallId`): a sub-agent writes no `result` to the parent's
   * stream, so its burst would never end. `activity` is left out too: it has no ending of
   * its own and would leave a stale `working`. @param kind only `tool_result` is read.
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
    // Written before the burst's first content so that content lands in it.
    this.say({ type: 'provider_turn' })
    this.sync()
  }

  /**
   * Latches a stop on the open turn or burst. It does not change the provider's word; it
   * picks the word of endings this machine writes (failTurn, fatal errors), so a stop
   * followed by a dying stream reads `interrupted`, not `failed`.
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
   * Records the provider's own word; an interrupt ask never rewrites it. A terminal with no
   * turn or burst open is dropped without `sync()`, which could otherwise publish `idle`
   * during teardown after {@link abandonWait} moved the count silently.
   */
  completeTurn(
    providerOutcome: TurnOutcome,
    errorMessage?: string,
    /** The usage limit a `failed` turn ended on, when its provider said so. */
    limit?: TurnLimit,
    /**
     * Whose ending this is, when the adapter can tell (Claude matches the message uuid the
     * `result` echoes). `'the-open-turn'` ends the open turn whatever debt stood;
     * `'not-the-open-turn'` can pay a debt or end a burst but never ends the open turn;
     * absent leaves attribution to this machine.
     */
    whose?: 'the-open-turn' | 'not-the-open-turn',
    /**
     * Login or billing refusal, or a content block, the provider reported on this ending;
     * see providerTurnEnding.
     */
    refused?: RefusedLoginSaid,
    providerFailure?: ProviderTurnFailure,
  ): boolean {
    if (this.isTerminal) return false
    // Whatever this ending belongs to, the words before it belong to that too.
    const words = this.lastWords
    this.lastWords = null
    if (whose === 'the-open-turn' && this.turn) this.turn.absorbsForeignTerminal = false
    if (whose === 'not-the-open-turn' && this.turn && !this.turn.absorbsForeignTerminal) {
      // A loop the provider ran for itself inside our turn; its ending is not this turn's.
      return false
    }
    if (this.unbidden) {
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
      // If a debt stood, this is its terminal.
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
    // An agent may answer, use a tool and add nothing: what it said last is then its answer.
    if (providerOutcome === 'completed' && words !== null && words !== 'marked')
      this.say({ type: 'assistant_message', phase: 'final', ...words })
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
   * Fail the open turn because this app could not run it. Not completeTurn: a turn carrying
   * a stopped turn's debt would absorb this ending as the debt's and stay open. A never-sent
   * turn hands back the debt it inherited.
   */
  failTurn(
    message: string,
    /** The message never left this app, so a burst it was to join keeps running. */
    said: {
      readonly neverSent?: true
      readonly providerFailure?: ProviderTurnFailure | undefined
      readonly refusedOver?: RefusedOver | undefined
      readonly outdated?: string | undefined
    } = {},
  ): void {
    if (this.isTerminal || !this.turn) return
    const interrupted = this.turn.interruptRequested
    const ended = this.takeTurn()
    if (ended?.joinedABurst === true && !interrupted && said.neverSent === true) {
      // The burst is the provider's again; its row is still open.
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
          ...(said.refusedOver === undefined ? {} : { refusedOver: said.refusedOver }),
          ...(said.outdated === undefined ? {} : { outdated: said.outdated }),
          ...endingMarksOf(ended),
        },
        ended,
      )
    }
    this.sync()
  }

  /**
   * End the open turn or burst ahead of the provider, as `interrupted` marked
   * `wordOf: 'this-app'`. @param expectTerminal whether the provider still owes a
   * terminal for it; a debt nobody was asked to pay would mute {@link noteProviderWork}.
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
   * A session-ending error (e.g. the provider process died): the error, at most one
   * terminal `turn` for the open turn or burst, then `errored`.
   */
  fatalError(
    message: string,
    endedByItsAdapter = false,
    didNotStart?: { readonly printed?: string },
  ): void {
    if (this.isTerminal) return
    // The freeze is taken before the error is emitted: `emit` is caller-supplied, and a caller
    // re-entering from it would otherwise get a second fatal error past an open guard.
    this._state = 'errored'
    // Detached before the error is emitted: with the turn still held, the stall watchdog
    // would count the fatal error as provider progress.
    const endedTurn = this.takeTurn()
    this.say({
      type: 'error',
      message,
      fatal: true,
      ...(endedByItsAdapter
        ? { endedByItsAdapter: true as const }
        : didNotStart
          ? { didNotStart }
          : { programStopped: {} }),
    })
    this.terminalizeErrored(endedTurn)
  }

  /**
   * fatalError's terminalization for a fatal error the caller already emitted, so the
   * transcript does not carry it twice. `loginRefused`/`onAKey` mark the `errored` status
   * and a `failed` ending.
   */
  fatalAfterReportedError(said: RefusedLoginSaid = {}): void {
    if (this.isTerminal) return
    this._state = 'errored'
    this.endedOnARefusedLogin = said.loginRefused === true
    this.endedOnARefusedKey = said.loginRefused === true && said.onAKey === true
    this.terminalizeErrored(this.takeTurn(), said)
  }

  /**
   * One count across every broker an adapter holds, so two open cards with one answered
   * still read `waiting_permission`.
   */
  beginWait(): void {
    this.waits += 1
    this.sync()
  }

  /** The watchdog reads hasProviderWork from before this event counts as provider work. */
  noteDelivered(event: RuntimeEvent, watchdog: StallWatchdog): void {
    watchdog.progress(event, this.hasProviderWork)
    if (isProviderWork(event)) this.noteProviderWork(event.type)
    if (event.type === 'assistant_message') this.noteWords(event)
    if (event.type === 'status') this.deliveredStatus = event.state
    if (event.type === 'session' && event.state !== 'ended') this.deliveredRef = event.ref
    if (event.type === 'conversation_reset') this.deliveredRef = event.ref
  }

  /**
   * One message can arrive in parts under its id, and saying it again replaces them all, so the
   * parts are kept together. Words without an id could only be repeated beside themselves.
   */
  private noteWords(said: Extract<RuntimeEvent, { type: 'assistant_message' }>): void {
    if (said.parentToolCallId !== undefined || said.text.trim() === '') return
    const { messageId, phase, text } = said
    const before = this.lastWords
    if (phase === 'final') this.lastWords = 'marked'
    // A remark on the work takes no answer's place.
    else if (phase === 'commentary' && before === 'marked') return
    else if (messageId === undefined) this.lastWords = null
    else {
      const goesOn = before !== null && before !== 'marked' && before.messageId === messageId
      this.lastWords = { messageId, text: goesOn ? before.text + text : text }
    }
  }

  /** Take one counted wait and give its caller an idempotent release. */
  holdWait(): () => void {
    this.beginWait()
    let held = true
    return () => {
      if (!held) return
      held = false
      this.endWait()
    }
  }

  /**
   * Releasing below zero is ignored: a negative count would stop the next card
   * publishing `waiting_permission`.
   */
  endWait(): void {
    if (this.waits === 0) return
    this.waits -= 1
    this.sync()
  }

  /**
   * Gives the slot back without publishing, for shutdown under an open card: a status
   * published here would land on an ending session.
   */
  abandonWait(): void {
    if (this.waits > 0) this.waits -= 1
  }

  /** Leaves the wait count alone: clearing it would publish `idle` while a card is still open. */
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

  beginClose(): boolean {
    if (this.isTerminal || this._state === 'closing') return false
    this._state = 'closing'
    return true
  }

  /**
   * No-op once closed or errored. With a null `ref` only `status:'ended'` is emitted,
   * since there is no ref to carry.
   */
  closeSession(ref: SessionRef | null): void {
    if (this._state === 'closed' || this._state === 'errored') return
    this._state = 'closed'
    this.takeTurn()
    if (ref) this.say({ type: 'session', state: 'ended', ref })
    this.sync()
  }

  /**
   * Order matters: a terminal state outranks a wait, and a wait outranks a turn or burst.
   * `working` covers an unbidden burst (so Idle does not show beside a working agent) but
   * not a background sub-agent.
   */
  private derive(): SessionStatus | null {
    if (this._state === 'errored') return 'errored'
    if (this._state === 'closed') return 'ended'
    // A wait shows even before the handshake, but not once closing: open cards are
    // safe-declined then, and counting them would hold the session on `waiting_permission`
    // through `turn -> idle -> ended`.
    if (this.waits > 0 && this._state !== 'closing') return 'waiting_permission'
    if (this._state === 'unstarted') return null
    // Before the handshake too: deferring it would publish `working` after the work began.
    if (this.turn || this.unbidden) return 'working'
    return 'idle'
  }

  private sync(): void {
    const next = this.derive()
    if (next === null || next === this.published) return
    this.published = next
    this.say({
      type: 'status',
      state: next,
      ...(next === 'errored' && this.endedOnARefusedLogin ? { loginRefused: true } : {}),
      ...(next === 'errored' && this.endedOnARefusedKey ? { onAKey: true } : {}),
    })
  }
}
