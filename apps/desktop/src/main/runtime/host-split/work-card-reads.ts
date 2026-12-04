import type { AgentCard, PieceOnTheCard, StoppedOnAPerson } from '../agent-directory'
import type { AgentState } from '../../../shared/agent-state-contracts'
import {
  agentStateOf,
  NOTHING_IN_THE_BACKGROUND,
  NOTHING_SCHEDULED,
} from '../../../shared/agent-state'
import type { Caller } from '../conversation-caller'
import { notedInBoth, type CardReads } from './answer-reads'
import type {
  ConversationWaiting,
  PieceRow,
  WhatAConversationIsWaitingOn,
  StateWork,
} from '../../../shared/task-contracts'
import {
  isRunnableHeldMessage,
  NO_PIECE_STOPPED,
  somethingRunnableIsHeld,
  type OwedBy,
  type Startable,
  type WhoOwesIt,
} from './deliveries'
import type { ItsLedger, StateLedger, WorkOutOf } from '../work-records'
import { REQUEST_IS_OPEN, aPersonOwesAnAnswerIn } from '../../../shared/questions'
import { rowsUnreadOnce, type RowsUnread } from '../../../shared/rows-unread'
import {
  theConversationCalled,
  theWorkAlone,
  type WorkThatNamesIt,
} from '../../../shared/piece-called'
import { earliest } from '../state-publication-inputs'
import { nameTheConversation, whoseConversationIs } from './whose-words'
import { aStartAPersonMayStop, onItsWayOut, type SessionSlot } from './session-slot'
import { skipTheLedger, type SessionStore } from '../../db/session-store'
import { composeWhatEachPieceIsWaitingOn } from '../../../shared/task-wait-vocabulary'
import type { WakeUp } from './wakes-and-restarts'
import type { QueuedMessage } from '../queued-message'
import type { WindowRoutingReads } from '../../db/window-routing-reads'
import type { WorkerBindingReading } from '../../../shared/worker-reading'
import type { ModelAndEffort } from '../../../shared/model-choice-contracts'
import type { CountedRows } from '../../../shared/persons-published'
import type { InstructionAskWaiting } from '../../../shared/own-instructions'

/** What WorkCardReads reaches in RuntimeHost, each read only when called. */
interface WorkCardReadsHost {
  arrivals(): ReadonlyMap<string, Promise<void>>
  heldAtAStop(): ReadonlyMap<string, QueuedMessage[]>
  owesTheAnswersOf(): Map<string, readonly string[]>
  slots(): ReadonlyMap<string, SessionSlot>
  startsInFlight(): ReadonlyMap<string, Promise<string>>
  waitsOnTheAnswerOf(): Map<string, string>
  waitsOnTheWorkOf(): Map<string, readonly string[]>
  wakeUps(): ReadonlyMap<string, WakeUp>
  windowRoutingReads(): WindowRoutingReads
  contextSizeOf(conversation: string): AgentCard['context']
  instructionAsksCounted(): CountedRows<InstructionAskWaiting>
  itsQueue(conversation: string): { readonly queued?: number | null }
  ledgerAsKept(read: (id: string) => ItsLedger): (id: string) => ItsLedger
  now(): number
  oneLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => ItsLedger
  oneOwedReadPerAnswer(ledgerOf: (id: string) => StateLedger): OwedBy
  oneStateLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => StateLedger
  oneStateWorkOutReadPerAnswer(unread?: RowsUnread): WorkOutOf<StateWork>
  oneWaitReadPerAnswer(
    unread?: RowsUnread,
    ledger?: (id: string) => StateLedger,
    workOut?: WorkOutOf<StateWork>,
  ): (id: string) => WhatAConversationIsWaitingOn
  oneWorkOutReadPerAnswer(unread?: RowsUnread): WorkOutOf
  owedAsKept(read: OwedBy): OwedBy
  profileOf(conversation: string): string | null
  questionHasStalled(
    asker: string,
    id: string,
    answererIds: readonly string[],
    ledgerOf?: (conversation: string) => ItsLedger,
  ): boolean
  startable(sessionId: string): Startable | null
  theIdsItStandsFor(sessionId: string): readonly string[]
  theOneInItsPlace(sessionId: string): string
  thePairItRunsOn(conversation: string): ModelAndEffort | null
  theServiceOf(
    conversation: string,
    rootlessReading?: () => boolean | undefined,
  ): string | 'unknown' | null
  theStarterOnACard(starter: string | null, conversation: string, reads: CardReads): string | null
  theWorkThatNamesUnder(conversation: string, piece: string | null): WorkThatNamesIt | null
  whatItIsStoppedOn(
    sessionId: string,
    ledger?: ItsLedger,
    permissionOnly?: boolean,
  ): StoppedOnAPerson | null
  workerFields(conversation: string): { readonly worker?: WorkerBindingReading }
  workThatNames(conversation: string, unread?: RowsUnread): WorkThatNamesIt | null
}

type WorkCardReadsDeps = {
  readonly store: Pick<
    SessionStore,
    | 'agentIdentities'
    | 'lastAskToStop'
    | 'lastEndedTurn'
    | 'messagesWaitingIn'
    | 'openPiecesOf'
    | 'parentOf'
    | 'recordedOne'
    | 'rootLines'
    | 'rootOf'
    | 'whatItRunsOn'
  >
}

/** One agent's card and what it is doing, as `list_agents`, `get_agent_status` and the window read it. */
export class WorkCardReads {
  constructor(
    private readonly readDeps: () => WorkCardReadsDeps,
    private readonly host: WorkCardReadsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): WorkCardReadsDeps {
    return this.readDeps()
  }

  /**
   * ⚑ **D-017 · R11 — the whole-table reads every card in one answer shares**, read once per call:
   * the roster that names each conversation (`610`), and which conversations are waiting on a
   * person's decision about their rules (one scan of every ledger's asks, rather than one per card).
   */
  cardReads(): CardReads {
    const unread = rowsUnreadOnce()
    const askers = this.host.windowRoutingReads().instructionAskers(unread)
    if (askers !== undefined)
      return {
        roster: this.deps.store.agentIdentities(),
        askingForRules: new Set(askers),
        asksUnread: unread.count,
      }
    const asks = this.host.instructionAsksCounted()
    return {
      roster: this.deps.store.agentIdentities(),
      askingForRules: new Set(asks.rows.map((waiting) => waiting.conversation)),
      asksUnread: asks.rowsUnread,
    }
  }

  /**
   * ⚑ **D-017 · R11 — what this agent is doing, in the ONE derivation** ({@link agentStateOf}) — the
   * words `list_agents`, `get_agent_status` and `list_tasks` say, and the window
   * draws: on its list reads, and told the moment it moves ({@link sayWhatMoved}, D-019).
   * ⛔ **Whether a process runs is not an input** (`05` rule 5).
   *
   *  - **needs you** — from its LEDGER, so it is the same whether or not it runs: a question asked of
   *    a person, a decision, an ask against its rules — ⚑ and a card open in a running conversation
   *    that went to nobody but a person (none routed to another conversation).
   *  - **active** — a start or a delivery on its way in, a reservation whose provider has not come
   *    up, or a turn running. ⚠️ A conversation on its way out is not: it is stopping.
   *  - **waiting on an answer from <name>** — ⚑ **R19**: an open question of its own that went to
   *    its parent, or to the agent it named — never *needs you*, and never in *Waiting on you*.
   *    ⚑ The name carries the piece that conversation owns (D-016 · commit 7 · R3).
   *  - **owes an answer to <name>** — ⚑ **F036**: a question still open that another conversation
   *    put to it as its parent or by name, each asker said once and named as above
   *    ({@link whoOwesIt}). ⛔ None once another conversation took its place: that one owes them.
   *  - **the background and the schedule** — the levels its running provider last stated
   *    ({@link HostedSession.background}); a conversation this app is not running has nothing in
   *    the background, and ⚑ D-029 the schedule its wake-up holds ({@link wakeUps}). ⚑ One on its
   *    way out keeps the schedule its life held until that wake-up takes it: a stop no longer takes
   *    its jobs, and the word would say *idle* for the length of the teardown.
   *  - **waiting on <name>** — ⚑ **D-036**: work it gave out that is still open, whatever its own
   *    depth, each conversation holding it said once and named as the one above is
   *    ({@link whoOwesIt}). ⛔ None once another conversation took its place: that one waits on it.
   */
  stateOf(
    sessionId: string,
    reads: CardReads,
    unread: RowsUnread,
    /**
     * ⚑ **D-019 · its two wait reads, when the caller holds them** ({@link waitAsLastRead});
     * absent, {@link whoOwesIt} reads them.
     */
    ledger?: StateLedger,
    /**
     * ⚑ **D-036 · the work it gave out, as the caller reads it** ({@link workOutAsLastRead}, or a
     * memo it shares); absent, {@link whoOwesIt} reads it.
     */
    workOut?: WorkOutOf<StateWork>,
    /**
     * ⚑ **F036 · the questions it owes an answer to, as the caller reads them**
     * ({@link owedAsLastRead}, or a memo it shares); absent, {@link whoOwesIt} reads them.
     */
    owedBy?: OwedBy,
  ): AgentState {
    const slot = this.host.slots().get(sessionId)
    const going = slot !== undefined && onItsWayOut(slot)
    const session = going ? null : (slot?.session ?? null)
    const status = session?.handle.status() ?? null
    const owed = this.whoOwesIt(sessionId, reads, unread, ledger, workOut, owedBy)
    // ⚑ **D-019 · a note of whose answer it waits on, as this derivation just read it**, so what
    // moves THAT conversation's name asks this one again. ⛔ Never an input.
    if (owed.askedOf === null) this.host.waitsOnTheAnswerOf().delete(sessionId)
    else this.host.waitsOnTheAnswerOf().set(sessionId, owed.askedOf)
    // ⚑ **D-036 · and whose conversations hold the work it gave**, for the same reason.
    if (owed.workIsWith.length === 0) this.host.waitsOnTheWorkOf().delete(sessionId)
    else this.host.waitsOnTheWorkOf().set(sessionId, owed.workIsWith)
    // ⚑ **F036 · and whose questions it owes an answer to**, for the same reason.
    if (owed.owedTo.length === 0) this.host.owesTheAnswersOf().delete(sessionId)
    else this.host.owesTheAnswersOf().set(sessionId, owed.owedTo)
    // 🔴 **541 · a reply still arriving is a turn being driven**, whatever the provider's status
    // says: text can stream after its `idle` (042), and {@link BeingDoneTracker} already holds that
    // fact for this conversation — the same one the window's pill reads — so it is read here and no
    // second source is made.
    const replying = session?.beingDone.current.streaming === true
    const starting = aStartAPersonMayStop(slot, this.host.startsInFlight().has(sessionId))
    const active =
      this.host.startsInFlight().has(sessionId) ||
      this.host.arrivals().has(sessionId) ||
      (slot !== undefined && !going && (slot.session === null || status === 'working' || replying))
    const answererIds =
      active || owed.owedQuestions.length === 0 ? [] : this.host.theIdsItStandsFor(sessionId)
    let stalledQuestion: string | undefined
    if (answererIds.length > 0) {
      const questionLedger = this.host.oneLedgerReadPerAnswer(unread)
      if (
        owed.owedQuestions.some(({ askedBy, requestId }) =>
          this.host.questionHasStalled(askedBy, requestId, answererIds, questionLedger),
        )
      ) {
        stalledQuestion = owed.owedQuestions.at(-1)?.requestId
      }
    }
    return agentStateOf(
      {
        needsYou: owed.needsYou,
        active,
        ...(starting ? { starting } : {}),
        waitingOnTheAnswerOf: owed.waitingOnTheAnswerOf,
        waitingOnTheAnswerSince: owed.waitingOnTheAnswerSince,
        owesAnAnswerTo: owed.owesAnAnswerTo,
        owesAnAnswerSince: owed.owesAnAnswerSince,
        ...(stalledQuestion === undefined
          ? {}
          : {
              stalledQuestion,
              ...(owed.owedQuestions.length > 1
                ? { unansweredQuestionCount: owed.owedQuestions.length }
                : {}),
            }),
        background: session?.background ?? NOTHING_IN_THE_BACKGROUND,
        scheduled:
          slot?.session?.scheduled ??
          this.host.wakeUps().get(sessionId)?.level ??
          NOTHING_SCHEDULED,
        waitingOnTheWorkOf: owed.waitingOnTheWorkOf,
        waitingOnTheWorkSince: owed.waitingOnTheWorkSince,
      },
      this.host.now(),
    )
  }

  /**
   * ⚑ **D-017 · R11 · R19 — who owes this conversation the next move, read ONCE for every reader**:
   * {@link stateOf}, the window's plates and rail ({@link whatEachConversationIsWaitingOn}) and
   * `interrupt_agent`'s refusal — so none of them works it out a second way.
   *
   *  - **needs you** — from its LEDGER, so it is the same whether or not it runs: a question asked of
   *    a person or passed up to one, a decision, an ask against its rules — ⚑ and a card open in a
   *    running conversation that went to nobody but a person (none routed to another conversation).
   *    ⚑ **F097** — and a piece it holds that waits on the person who wrote to it
   *    ({@link aPieceItHoldsWaitsOnWhoWrote}).
   *  - **whose answer it waits on** — an open question of its own that went to its parent, or to the
   *    agent it named: that conversation (`askedOf`, as it stands now) and what to call it.
   *  - ⚑ **D-036 · who holds the work it gave out** — the conversations holding a piece of it that
   *    is still open, each once, in the order of its oldest open give (`workIsWith`), and what to
   *    call each, as the one it waits on for an answer is called.
   *  - ⚑ **F036 · who waits on an answer from it** — the askers of the questions it owes
   *    ({@link oneOwedReadPerAnswer}), each once, oldest first (`owedTo`), and what to call each.
   *
   * ⚑ **Which open requests still stand**: a question this app asked stands in its ledger until it
   * is settled, whatever runs; ⚠️ a card its PROVIDER holds stands only while the provider is parked
   * on it — a turn that ended without a row settling it (a stop that raced its routing) left no card
   * anybody can answer.
   */
  private whoOwesIt(
    sessionId: string,
    reads: CardReads,
    unread: RowsUnread,
    { routings, raised }: StateLedger = this.host.oneStateLedgerReadPerAnswer(unread)(sessionId),
    workOut: WorkOutOf<StateWork> = this.host.oneStateWorkOutReadPerAnswer(unread),
    // ⚑ The askers' ledgers on a note of their own: what they cannot read is not this one's record;
    // a running asker's as kept, and a running answerer's owed answers as kept.
    owed: OwedBy = this.host.owedAsKept(
      this.host.oneOwedReadPerAnswer(
        this.host.ledgerAsKept(this.host.oneLedgerReadPerAnswer(rowsUnreadOnce())),
      ),
    ),
    /** Pieces it gave whose holder has stopped with them: it waits on nobody for those. */
    stopped: ReadonlySet<string> = NO_PIECE_STOPPED,
  ): WhoOwesIt {
    const slot = this.host.slots().get(sessionId)
    const going = slot !== undefined && onItsWayOut(slot)
    const status = going ? null : (slot?.session?.handle.status() ?? null)
    const standing = routings.filter(
      (one) =>
        REQUEST_IS_OPEN[one.state] &&
        (raised.get(one.requestId)?.raisedBy === 'this-app' || status === 'waiting_permission'),
    )
    const theirs = standing.find((one) => one.went.to !== 'a-person' && one.parent !== null)
    const askedOf =
      theirs?.parent === undefined || theirs.parent === null
        ? null
        : this.host.theOneInItsPlace(theirs.parent)
    const itStandsForItself = this.host.theOneInItsPlace(sessionId) === sessionId
    // ⚑ **D-036 · R1 — who holds the work it gave that is still open, each once**, in the order of
    // its oldest open give: whatever became of the piece that work hangs under, and stalled or not —
    // a stalled piece is still open, and still this one's to follow up or take back. ⛔ None, and
    // nothing read, once another conversation took its place: the replies go on to that one, which
    // counts this one's gives as its own ({@link theIdsItStandsFor}).
    const gaveOut = itStandsForItself ? workOut(sessionId) : []
    const stillWith = gaveOut.filter((one) => !stopped.has(one.piece))
    const workIsWith = [...new Set(stillWith.map((one) => one.owner))]
    const owedNow = itStandsForItself ? owed(sessionId) : []
    // ⚑ **F036 · who waits on an answer from it, each once**, in the order of its oldest question —
    // ⛔ none once another conversation took its place: that one owes them ({@link theIdsItStandsFor}).
    const owedTo = [...new Set(owedNow.map((one) => one.askedBy))]
    // ⚑ **F036 · each asker as it stands now** — the one in its place, if one took it — ⚑ F033 · with
    // the piece its oldest open question was asked under.
    const askedUnder = new Map<string, string | null>()
    for (const one of owedNow) {
      const asker = this.host.theOneInItsPlace(one.askedBy)
      if (!askedUnder.has(asker)) askedUnder.set(asker, one.piece)
    }
    // ⚑ **F033 · each named as one piece alone** ({@link theWorkAlone}): a wait's words say what it
    // waits on themselves, and count the others (*"+1"*).
    const called = (conversation: string, named: WorkThatNamesIt | null): string =>
      theConversationCalled(
        reads.nameOf?.(conversation) ??
          nameTheConversation(whoseConversationIs(this.host.profileOf(conversation), reads.roster)),
        theWorkAlone(named),
      )
    return {
      needsYou:
        aPersonOwesAnAnswerIn(standing) ||
        reads.askingForRules.has(sessionId) ||
        (status === 'waiting_permission' && theirs === undefined),
      askedOf,
      // ⚑ **D-016 · commit 7 · R3 — named by the piece it owns**: a question can go to any of one
      // agent's conversations, and the agent's name alone could name two. ⚑ **F033 · by its piece
      // on the chain of the one the question was asked under** — the giver's, the piece it gave this
      // from. ⚠️ Its ledger is not this one's, so what it cannot read is warned there and never
      // counted here.
      waitingOnTheAnswerOf:
        askedOf === null || theirs === undefined
          ? null
          : called(
              askedOf,
              this.host.theWorkThatNamesUnder(askedOf, raised.get(theirs.requestId)?.piece ?? null),
            ),
      waitingOnTheAnswerSince: askedOf === null || theirs === undefined ? null : theirs.at,
      workIsWith,
      waitingOnTheWorkSince: earliest(stillWith.map((one) => one.givenAt)),
      // ⚑ **D-036 · R1 — each named as agents are named everywhere** (D-016 · commit 7 · R3) — ⚑
      // **F033 · by the oldest open piece it holds from this one**, the work this one waits on. ⛔
      // Read afresh, never off {@link gaveOut}: those rows are kept until a give, a reply or a
      // take-back moves them, and a retitle moves none of those — the name would keep the old title.
      waitingOnTheWorkOf: workIsWith.map((holder) =>
        called(
          holder,
          this.host.theWorkThatNamesUnder(
            holder,
            stillWith.find((one) => one.owner === holder)?.piece ?? null,
          ),
        ),
      ),
      owedTo,
      // ⚑ **F036 · …named as everywhere, once** — ⚑ **F033 · by the piece it asked under**, as that
      // question's own words name it. ⚠️ Its ledger is not this one's either — warned there, never
      // counted here.
      owesAnAnswerTo: [...askedUnder].map(([asker, piece]) =>
        called(asker, this.host.theWorkThatNamesUnder(asker, piece)),
      ),
      owesAnAnswerSince: earliest(owedNow.map((one) => one.at)),
      owedQuestions: owedNow,
    }
  }

  /**
   * ⚑ **D-017 · R11 · R19 — {@link whoOwesIt}, as the window's reading carries it.** ⚑ The work it
   * gave whose holder has stopped with it is said apart ({@link theWorkThatStopped}), and it waits
   * on nobody for that work. ⛔ The state `list_agents` says is {@link stateOf}'s, which still names
   * those holders.
   */
  whatItIsOwed(
    sessionId: string,
    reads: CardReads,
    unread: RowsUnread,
    ledger: ItsLedger,
    workOut: WorkOutOf,
    waiting: (id: string) => WhatAConversationIsWaitingOn,
  ): Pick<
    ConversationWaiting,
    | 'needsYou'
    | 'waitingOnTheAnswerOf'
    | 'waitingOnTheAnswerSince'
    | 'waitingOnTheWorkOf'
    | 'waitingOnTheWorkSince'
    | 'stoppedWork'
  > {
    const stopped =
      this.host.theOneInItsPlace(sessionId) === sessionId
        ? this.theWorkThatStopped(workOut(sessionId), waiting, unread)
        : []
    // ⚑ **F036 · what it owes is not read here**: these waits do not carry it yet (the window
    // half), and reading every asker's ledger for a word nobody draws is what F071 measured.
    const owed = this.whoOwesIt(
      sessionId,
      reads,
      unread,
      ledger,
      workOut,
      () => [],
      new Set(stopped.map((one) => one.piece)),
    )
    return {
      needsYou: owed.needsYou,
      waitingOnTheAnswerOf: owed.waitingOnTheAnswerOf,
      waitingOnTheAnswerSince: owed.waitingOnTheAnswerSince,
      waitingOnTheWorkOf: owed.waitingOnTheWorkOf,
      waitingOnTheWorkSince: owed.waitingOnTheWorkSince,
      stoppedWork: stopped.map((one) => ({
        piece: one.piece,
        label: one.label,
        holder: nameTheConversation(
          whoseConversationIs(this.host.profileOf(one.owner), reads.roster),
        ),
        holderConversation: one.owner,
        at: one.at,
      })),
    }
  }

  /**
   * The pieces among `given`, open work a conversation gave, whose holder has stopped with them:
   * the fold stalled the piece and nothing has driven it since; COMPOSED it is still stalled, so
   * its holder asked no question about it, owes a person no card and handed none of it out; and
   * nothing is on its way to the holder ({@link nothingIsOnItsWayTo}). ⚑ A piece parked on purpose,
   * or waiting on the person who wrote, is never stalled. Each with the moment it stopped.
   * ⛔ Only at a holder that is no service: a service's piece is cleared by its own door, while
   * services are on ({@link aPersonMayTakeItBack}).
   */
  theWorkThatStopped(
    given: readonly PieceRow[],
    waiting: (id: string) => WhatAConversationIsWaitingOn,
    answer?: RowsUnread,
  ): readonly (PieceRow & { readonly at: number })[] {
    const stalled = given.filter((piece) => piece.state === 'stalled')
    if (stalled.length === 0) return []
    return composeWhatEachPieceIsWaitingOn(stalled, waiting).flatMap((piece) =>
      piece.state === 'stalled' &&
      piece.stalledAt !== null &&
      this.itsHolderIsStopped(piece.owner, answer)
        ? [{ ...piece, at: piece.stalledAt }]
        : [],
    )
  }

  /**
   * Whether `holder`, holding a stalled piece, has stopped with it: it is no service (a service's
   * piece keeps its own door and rule) and nothing is on its way to it ({@link nothingIsOnItsWayTo}).
   * ⚑ The one rule for the giver's line, *Waiting on you* and a person's hand-back.
   */
  itsHolderIsStopped(holder: string, answer?: RowsUnread): boolean {
    return this.host.theServiceOf(holder) === null && this.nothingIsOnItsWayTo(holder, answer)
  }

  /**
   * Whether nothing is on its way to `holder` that would drive what it holds: no start of it, no
   * turn running, and no words held for it, in its mailbox or for its next start. ⚑ Where that
   * can't be read, something may be, and it says no. What it could not read is also counted in
   * `answer`, the answer this is part of.
   */
  nothingIsOnItsWayTo(holder: string, answer?: RowsUnread): boolean {
    if (this.host.startsInFlight().has(holder) || this.host.arrivals().has(holder)) return false
    if (this.host.heldAtAStop().get(holder)?.some(isRunnableHeldMessage) === true) return false
    const slot = this.host.slots().get(holder)
    if (slot !== undefined) {
      const session = slot.session
      if (session === null) return false
      return session.handle.status() !== 'working' && !somethingRunnableIsHeld(session)
    }
    // ⛔ A held row that can't be read may be words on their way: none is said only of a whole read
    // of this holder's own, whatever else the answer could not read.
    const own = rowsUnreadOnce()
    const unread = answer === undefined ? own : notedInBoth(own, answer)
    try {
      const waiting = this.deps.store.messagesWaitingIn(holder, unread)
      return !waiting.some(isRunnableHeldMessage) && own.count === 0 && own.ledgersSkipped === 0
    } catch (error) {
      skipTheLedger(holder, error, unread.in(holder))
      return false
    }
  }

  /**
   * ⚑ **D-017 · R2 · one agent's card, when this app is not running it** — {@link agentCard}'s
   * no-slot branch.
   *
   */
  stoppedCardFor(
    sessionId: string,
    _by: Caller,
    _me: string | null,
    seeHeldPiece?: (piece: PieceRow) => void,
  ): AgentCard | null {
    void _by
    void _me
    const stopped = this.host.startable(sessionId)
    if (stopped === null) return null
    return this.stoppedCard(stopped, this.cardReads(), seeHeldPiece)
  }

  /**
   * ⚑ **D-017 · R2 · {@link cardFor}, for a conversation this app is not running** — every field
   * from the ledger, because there is no slot and nothing running to read.
   *
   * ⚑ **`spawnedBy` is the parent**, which is what {@link resumeSession} writes into the slot the
   * next message will reserve (341's live half, re-derived) — so the card does not change that field
   * across the start it describes. ⚑ **`state` is the one derivation's**, off the ledger and — D-029
   * — its wake-up: see {@link AgentCard.state}.
   */
  stoppedCard(
    stopped: Startable,
    reads: CardReads,
    seeHeldPiece?: (piece: PieceRow) => void,
  ): AgentCard {
    const unread = rowsUnreadOnce()
    // ⚑ **D-036 · one read of each for its state and its pieces** — as in {@link cardFor}.
    const ledger = this.host.oneLedgerReadPerAnswer(unread)
    const workOut = this.host.oneWorkOutReadPerAnswer(rowsUnreadOnce())
    return {
      agent: stopped.id,
      ...this.host.workerFields(stopped.id),
      lastActiveAt: this.deps.store.recordedOne(stopped.id)?.updatedAt ?? null,
      context: this.host.contextSizeOf(stopped.id),
      whose: whoseConversationIs(stopped.profileId, reads.roster),
      provider: stopped.provider,
      state: this.stateOf(stopped.id, reads, unread, ledger(stopped.id), workOut),
      // ⚑ A conversation this app is not running runs no turn, so nothing stops one.
      stoppedOnAPerson: null,
      spawnedBy: stopped.parent,
      parent: stopped.parent,
      named: this.host.workThatNames(stopped.id, unread),
      parentCalled: this.host.theStarterOnACard(stopped.parent, stopped.id, reads),
      lastEndedTurn: this.deps.store.lastEndedTurn(stopped.id, unread),
      lastAskToStop: this.deps.store.lastAskToStop(stopped.id, unread),
      pieces: this.piecesOnTheCard(stopped.id, unread, ledger, workOut, seeHeldPiece),
      ...this.host.itsQueue(stopped.id),
      runsOn: this.whatACardSaysItRunsOn(stopped.id),
      rowsUnread: unread.count,
      ledgersSkipped: unread.ledgersSkipped,
      // ⚑ Last, because the reads above are what it counts — as in {@link cardFor}.
    }
  }

  cardFor(
    slot: SessionSlot,
    reads: CardReads,
    seeHeldPiece?: (piece: PieceRow) => void,
  ): AgentCard {
    const session = slot.session
    const parent = this.deps.store.parentOf(slot.id)
    // 🔴 **676 · F3 — one set per CARD** ({@link AgentCard.rowsUnread}), read after both ledger reads.
    const unread = rowsUnreadOnce()
    // ⚑ **D-036 · one read of its wait reads, and one of the work it gave out, for its state and
    // its pieces alike** ({@link piecesOnTheCard}). ⚠️ The second is read from the ledgers of the
    // conversations holding that work, never from its own record, so it notes what it cannot read —
    // a torn row, or a whole ledger whose fold throws — in a note of its own that nothing reads
    // back: skipped and warned there, never thrown here, and never counted on this card.
    const ledger = this.host.oneLedgerReadPerAnswer(unread)
    const workOut = this.host.oneWorkOutReadPerAnswer(rowsUnreadOnce())
    return {
      agent: slot.id,
      ...this.host.workerFields(slot.id),
      lastActiveAt: this.deps.store.recordedOne(slot.id)?.updatedAt ?? null,
      context: this.host.contextSizeOf(slot.id),
      // The reservation's claim while the launch is in flight, the launch's own answer after it
      // lands — the same pair, in the same order, that `give_work`'s lookup reads.
      //
      // 🔴 **610 · and the pair is handed to {@link whoseConversationIs} rather than shipped raw**
      // (HO-092 §2). ⛔ **The `??` chain's own `null` is the forbidden input** — see
      // {@link SessionSlot.profileId}, whose docblock names the conversation adopted out of a
      // provider home — so the naming is asked POSITIVELY, on the slot's own claim, and this line
      // is the only place that answer is computed.
      whose: whoseConversationIs(slot.profileId ?? session?.profileId ?? null, reads.roster),
      provider: slot.provider ?? session?.provider ?? null,
      // ⚑ **D-017 · R11 — the one derivation**, fed from the slot and the ledger: see {@link stateOf}.
      state: this.stateOf(slot.id, reads, unread, ledger(slot.id), workOut),
      stoppedOnAPerson: this.host.whatItIsStoppedOn(slot.id, ledger(slot.id)),
      // ⚑ **Live first, then the ledger, and they are one answer asked at two moments.**
      // `spawnedBy` is set at RESERVATION and the row is written from `onRegistered`, so a spawn
      // still launching reports its parent from the slot while the ledger has nothing yet. ⚠️ After
      // 373 a REOPENED child reports it from the slot as well, because the resume derived the
      // slot's value from the very row this method reads at the top.
      spawnedBy: slot.spawnedBy,
      parent,
      // ⚑ **D-016 · commit 7 · R2 — the work that names it, and its parent** — see
      // {@link AgentCard.named}. ⚠️ Only its OWN ledger counts toward {@link AgentCard.rowsUnread}:
      // a parent's that cannot be read names nothing, and is warned where it is skipped.
      named: this.host.workThatNames(slot.id, unread),
      parentCalled: this.host.theStarterOnACard(parent, slot.id, reads),
      // ⛔ **From the LEDGER and never from the slot** (395): the slot holds what is happening NOW,
      // and these are the two fields on the card about what already happened. ⚠️ A reopened
      // conversation reports the ending of the turn it was reopened over, because that is the last
      // one this app holds.
      lastEndedTurn: this.deps.store.lastEndedTurn(slot.id, unread),
      // 🔴 **484 · the CONVERSATION's ask, not the turn's** — see {@link AgentCard.lastAskToStop}.
      // ⛔ A second store read rather than a field derived from the one above, because the row it
      // finds is precisely the row that one cannot reach.
      lastAskToStop: this.deps.store.lastAskToStop(slot.id, unread),
      // ⚑ **D-016 · the pieces it holds** — see {@link piecesOnTheCard}.
      pieces: this.piecesOnTheCard(slot.id, unread, ledger, workOut, seeHeldPiece),
      ...this.host.itsQueue(slot.id),
      // ⚑ **D-042 · R6** — see {@link whatACardSaysItRunsOn}.
      runsOn: this.whatACardSaysItRunsOn(slot.id),
      // 🔴 **676 · F3 — LAST, after every read has met what it met** ({@link AgentCard.rowsUnread}).
      rowsUnread: unread.count,
      ledgersSkipped: unread.ledgersSkipped,
    }
  }

  /**
   * ⚑ **D-042 · R6 — what a card says a conversation runs on**: the pair its next turn asks for when
   * it runs, else its row's; and what its provider last reported — the live descriptor when it runs,
   * else what its row kept ({@link recordWhatItReportsRunning}).
   */
  whatACardSaysItRunsOn(conversation: string): AgentCard['runsOn'] {
    const running = this.host.slots().get(conversation)?.session ?? null
    const info = running?.handle.agentInfo
    const kept = this.deps.store.whatItRunsOn(conversation)
    const reported =
      info?.model !== undefined
        ? {
            model: info.model,
            effort: info.reasoningEffortReported === true ? (info.reasoningEffort ?? null) : null,
          }
        : kept?.reportedModel != null
          ? { model: kept.reportedModel, effort: kept.reportedEffort }
          : null
    return { selected: this.host.thePairItRunsOn(conversation), reported }
  }

  /**
   * 🔴 **D-016 · the pieces a card shows** (spec D17) — its root first, with no state of its own (a
   * root's state is its conversation's, which is the card's), then the pieces it holds that are
   * still OPEN, composed as `list_tasks` composes them. ⛔ **Open only**, so a long-lived helper's
   * card does not grow without bound; a piece's whole record is `list_tasks`'.
   */
  private piecesOnTheCard(
    sessionId: string,
    unread: RowsUnread,
    /** ⚑ **D-036 · the card's own reads**, which its state read first — see {@link cardFor}. */
    ledger: (id: string) => ItsLedger,
    workOut: WorkOutOf,
    seeHeldPiece?: (piece: PieceRow) => void,
  ): readonly PieceOnTheCard[] {
    const root = this.deps.store.rootOf(sessionId)
    const open = composeWhatEachPieceIsWaitingOn(
      this.deps.store.openPiecesOf(sessionId, unread),
      this.host.oneWaitReadPerAnswer(unread, ledger, workOut),
    )
    return [
      ...(root === null
        ? []
        : [
            {
              piece: root.piece,
              label: root.label,
              title: this.deps.store.rootLines(root.piece).title,
              state: null,
            },
          ]),
      ...open.map((one) => {
        seeHeldPiece?.(one)
        return {
          piece: one.piece,
          label: one.label,
          title: one.title,
          state: one.state,
        }
      }),
    ]
  }
}
