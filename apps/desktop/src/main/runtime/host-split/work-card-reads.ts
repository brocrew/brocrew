import type { HeldQueue } from './held-queue'
import type { AgentCard, PieceOnTheCard, StoppedOnAPerson } from '../agent-directory'
import type { PerAnswerReads } from './per-answer-reads'
import type { AgentState } from '../../../shared/agent-state-contracts'
import {
  agentStateOf,
  NOTHING_IN_THE_BACKGROUND,
  NOTHING_SCHEDULED,
} from '../../../shared/agent-state'
import { recordedServerLaunch } from '../host-connections'
import type { Caller } from '../conversation-caller'
import type { CardReads } from './answer-reads'
import type {
  ConversationWaiting,
  PieceRow,
  WhatAConversationIsWaitingOn,
  StateWork,
} from '../../../shared/task-contracts'
import {
  NO_PIECE_STOPPED,
  somethingRunnableIsHeld,
  type OwedBy,
  type Startable,
  type WhoOwesIt,
} from './deliveries'
import { whatHeldWordsWaitFor } from '../session-disclosures'
import type { ItsLedger, QuestionLedger, StateLedger, WorkOutOf } from '../work-records'
import { REQUEST_IS_OPEN, aPersonOwesAnAnswerIn } from '../../../shared/questions'
import { notedInBoth, rowsUnreadOnce, type RowsUnread } from '../../../shared/rows-unread'
import {
  theConversationCalled,
  theWorkAlone,
  type WorkThatNamesIt,
} from '../../../shared/piece-called'
import { earliest } from '../state-publication-inputs'
import { nameTheConversation, whoseConversationIs } from './whose-words'
import { aStartAPersonMayStop, onItsWayOut, type SessionSlot } from './session-slot'
import { skipTheLedger, type SessionStore } from '../../db/session-store'
import type { WindowRoutingReads } from '../../database/index'
import { composeWhatEachPieceIsWaitingOn } from '../../../shared/task-wait-vocabulary'
import type { WakeUp } from './wakes-and-restarts'
import type { QueuedMessage } from '../queued-message'
import type { WorkerBindingReading } from '../../../shared/worker-reading'
import type { ModelAndEffort } from '../../../shared/model-choice-contracts'
import type { CountedRows } from '../../../shared/persons-published'
import type { InstructionAskWaiting } from '../../../shared/own-instructions'

/** What WorkCardReads reaches in RuntimeHost, each read only when called. */
interface WorkCardReadsHost {
  startsATurn: HeldQueue['startsATurn']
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
  isAskedOfItsServer(sessionId: string): boolean
  isOutOfReach(sessionId: string): boolean
  itsQueue(conversation: string): { readonly queued?: number | null }
  leftOnTheirServers(): readonly string[]
  ledgerAsKept(read: (id: string) => ItsLedger): (id: string) => ItsLedger
  now(): number
  oneLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => ItsLedger
  oneOwedReadPerAnswer(ledgerOf: (id: string) => StateLedger): OwedBy
  oneStateLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => StateLedger
  oneStateWorkOutReadPerAnswer(unread?: RowsUnread): WorkOutOf<StateWork>
  oneWaitReadPerAnswer: PerAnswerReads['oneWaitReadPerAnswer']
  oneWorkOutReadPerAnswer(unread?: RowsUnread): WorkOutOf
  owedAsKept(read: OwedBy): OwedBy
  profileOf(conversation: string): string | null
  questionHasStalled(
    asker: string,
    id: string,
    answererIds: readonly string[],
    ledgerOf?: (conversation: string) => QuestionLedger,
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
    | 'theOpenTurn'
    | 'newestOfType'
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

  stateOf(
    sessionId: string,
    reads: CardReads,
    unread: RowsUnread,
    ledger?: StateLedger,
    workOut?: WorkOutOf<StateWork>,
    owedBy?: OwedBy,
    questionLedger?: (id: string) => QuestionLedger,
  ): AgentState {
    const owed = this.whoOwesIt(sessionId, reads, unread, ledger, workOut, owedBy)
    if (owed.askedOf === null) this.host.waitsOnTheAnswerOf().delete(sessionId)
    else this.host.waitsOnTheAnswerOf().set(sessionId, owed.askedOf)
    if (owed.workIsWith.length === 0) this.host.waitsOnTheWorkOf().delete(sessionId)
    else this.host.waitsOnTheWorkOf().set(sessionId, owed.workIsWith)
    if (owed.owedTo.length === 0) this.host.owesTheAnswersOf().delete(sessionId)
    else this.host.owesTheAnswersOf().set(sessionId, owed.owedTo)
    return this.stateWith(sessionId, owed, unread, questionLedger)
  }

  /** The state as read, keeping none of whom it waits on or owes as the host's. */
  stateAsRead(
    sessionId: string,
    reads: CardReads,
    unread: RowsUnread,
    ledger?: StateLedger,
    workOut?: WorkOutOf<StateWork>,
    owedBy?: OwedBy,
    questionLedger?: (id: string) => QuestionLedger,
  ): AgentState {
    const owed = this.whoOwesIt(sessionId, reads, unread, ledger, workOut, owedBy)
    return this.stateWith(sessionId, owed, unread, questionLedger)
  }

  private stateWith(
    sessionId: string,
    owed: WhoOwesIt,
    unread: RowsUnread,
    questionLedger?: (id: string) => QuestionLedger,
  ): AgentState {
    const slot = this.host.slots().get(sessionId)
    const going = slot !== undefined && onItsWayOut(slot)
    const session = going ? null : (slot?.session ?? null)
    const status = session?.handle.status() ?? null
    const replying = session?.beingDone.current.streaming === true
    const starting = aStartAPersonMayStop(slot, this.host.startsInFlight().has(sessionId))
    // Its place is held while its server is asked about it: that alone doesn't say it works.
    const onlyAsked = !going && slot?.session === null && this.host.isAskedOfItsServer(sessionId)
    const notMetAgain = slot === undefined || onlyAsked
    // One that compacts what it was told works without an open turn.
    const lastHeard =
      notMetAgain && this.host.leftOnTheirServers().includes(sessionId)
        ? this.deps.store.newestOfType?.(sessionId, 'status')?.event
        : undefined
    const detachedTurn =
      (lastHeard?.type === 'status' && lastHeard.state === 'working') ||
      (notMetAgain &&
        this.deps.store.theOpenTurn(sessionId) !== null &&
        recordedServerLaunch(this.deps.store, sessionId) !== undefined)
    const waitingForAPick =
      session !== null && somethingRunnableIsHeld(session) ? whatHeldWordsWaitFor(session) : null
    const active =
      detachedTurn ||
      waitingForAPick !== null ||
      this.host.startsInFlight().has(sessionId) ||
      this.host.arrivals().has(sessionId) ||
      (slot !== undefined &&
        !going &&
        ((slot.session === null && !onlyAsked) || status === 'working' || replying))
    const answererIds =
      active || owed.owedQuestions.length === 0 ? [] : this.host.theIdsItStandsFor(sessionId)
    let stalledQuestion: string | undefined
    if (answererIds.length > 0) {
      const readQuestionLedger = questionLedger ?? this.host.oneLedgerReadPerAnswer(unread)
      if (
        owed.owedQuestions.some(({ askedBy, requestId }) =>
          this.host.questionHasStalled(askedBy, requestId, answererIds, readQuestionLedger),
        )
      ) {
        stalledQuestion = owed.owedQuestions.at(-1)?.requestId
      }
    }
    return agentStateOf(
      {
        needsYou: owed.needsYou,
        // Its link was lost while it ran, or it wasn't met again since the app was opened. An idle
        // one says so once its server gave no answer, not while it is first asked.
        disconnected:
          detachedTurn ||
          (notMetAgain && this.host.isOutOfReach(sessionId)) ||
          session?.liveness.current.state === 'disconnected',
        active,
        ...(status === 'waiting_permission' ? { parkedOnACard: true } : {}),
        ...(starting ? { starting } : {}),
        ...(waitingForAPick === null ? {} : { waitingForAPick }),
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

  private whoOwesIt(
    sessionId: string,
    reads: CardReads,
    unread: RowsUnread,
    { routings, raised }: StateLedger = this.host.oneStateLedgerReadPerAnswer(unread)(sessionId),
    workOut: WorkOutOf<StateWork> = this.host.oneStateWorkOutReadPerAnswer(unread),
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
    const gaveOut = itStandsForItself ? workOut(sessionId) : []
    const stillWith = gaveOut.filter((one) => !stopped.has(one.piece))
    const workIsWith = [...new Set(stillWith.map((one) => one.owner))]
    const owedNow = itStandsForItself ? owed(sessionId) : []
    const owedTo = [...new Set(owedNow.map((one) => one.askedBy))]
    const askedUnder = new Map<string, string | null>()
    for (const one of owedNow) {
      const asker = this.host.theOneInItsPlace(one.askedBy)
      if (!askedUnder.has(asker)) askedUnder.set(asker, one.piece)
    }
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
      owesAnAnswerTo: [...askedUnder].map(([asker, piece]) =>
        called(asker, this.host.theWorkThatNamesUnder(asker, piece)),
      ),
      owesAnAnswerSince: earliest(owedNow.map((one) => one.at)),
      owedQuestions: owedNow,
    }
  }

  whatItIsOwed(
    sessionId: string,
    reads: CardReads,
    unread: RowsUnread,
    ledger: StateLedger,
    workOut: WorkOutOf<StateWork>,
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

  theWorkThatStopped<T extends StateWork>(
    given: readonly T[],
    waiting: (id: string) => WhatAConversationIsWaitingOn,
    answer?: RowsUnread,
  ): readonly (T & { readonly at: number })[] {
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

  itsHolderIsStopped(holder: string, answer?: RowsUnread): boolean {
    return this.host.theServiceOf(holder) === null && this.nothingIsOnItsWayTo(holder, answer)
  }

  nothingIsOnItsWayTo(holder: string, answer?: RowsUnread): boolean {
    if (this.host.startsInFlight().has(holder) || this.host.arrivals().has(holder)) return false
    if (this.host.startsATurn(holder, this.host.heldAtAStop().get(holder) ?? [])) return false
    const slot = this.host.slots().get(holder)
    if (slot !== undefined) {
      const session = slot.session
      if (session === null) return false
      return (
        session.handle.status() !== 'working' && !this.host.startsATurn(holder, session.mailbox)
      )
    }
    const own = rowsUnreadOnce()
    const unread = answer === undefined ? own : notedInBoth(own, answer)
    try {
      const waiting = this.deps.store.messagesWaitingIn(holder, unread)
      return !this.host.startsATurn(holder, waiting) && own.count === 0 && own.ledgersSkipped === 0
    } catch (error) {
      skipTheLedger(holder, error, unread.in(holder))
      return false
    }
  }

  stoppedCardFor(sessionId: string, _by: Caller, _me: string | null): AgentCard | null {
    void _by
    void _me
    const stopped = this.host.startable(sessionId)
    if (stopped === null) return null
    return this.stoppedCard(stopped, this.cardReads())
  }

  stoppedCard(
    stopped: Startable,
    reads: CardReads,
    seeHeldPiece?: (piece: PieceRow) => void,
  ): AgentCard {
    return this.cardOf(
      stopped.id,
      {
        profileId: stopped.profileId,
        provider: stopped.provider,
        spawnedBy: stopped.parent,
        parent: stopped.parent,
        stoppedOnAPerson: () => null,
      },
      reads,
      seeHeldPiece,
    )
  }

  cardFor(
    slot: SessionSlot,
    reads: CardReads,
    seeHeldPiece?: (piece: PieceRow) => void,
  ): AgentCard {
    const session = slot.session
    const parent = this.deps.store.parentOf(slot.id)
    return this.cardOf(
      slot.id,
      {
        profileId: slot.profileId ?? session?.profileId ?? null,
        provider: slot.provider ?? session?.provider ?? null,
        spawnedBy: slot.spawnedBy,
        parent,
        stoppedOnAPerson: (ledger) => this.host.whatItIsStoppedOn(slot.id, ledger(slot.id)),
      },
      reads,
      seeHeldPiece,
    )
  }

  /**
   * The card of a stopped conversation and of a live one, read the same way from the ledger and the
   * work records: each entry supplies who the conversation is, where it came from, and what it is
   * stopped on a person for. The reads run in the order the fields are listed, and the unread tally
   * is taken after them.
   */
  private cardOf(
    id: string,
    who: {
      readonly profileId: string | null
      readonly provider: AgentCard['provider']
      readonly spawnedBy: AgentCard['spawnedBy']
      readonly parent: AgentCard['parent']
      readonly stoppedOnAPerson: (
        ledger: ReturnType<WorkCardReadsHost['oneLedgerReadPerAnswer']>,
      ) => AgentCard['stoppedOnAPerson']
    },
    reads: CardReads,
    seeHeldPiece?: (piece: PieceRow) => void,
  ): AgentCard {
    const unread = rowsUnreadOnce()
    const ledger = this.host.oneLedgerReadPerAnswer(unread)
    const workOut = reads.given ?? this.host.oneWorkOutReadPerAnswer(rowsUnreadOnce())
    return {
      agent: id,
      ...this.host.workerFields(id),
      lastActiveAt: this.deps.store.recordedOne(id)?.updatedAt ?? null,
      context: this.host.contextSizeOf(id),
      whose: whoseConversationIs(who.profileId, reads.roster),
      provider: who.provider,
      state: this.stateOf(id, reads, unread, ledger(id), workOut),
      stoppedOnAPerson: who.stoppedOnAPerson(ledger),
      spawnedBy: who.spawnedBy,
      parent: who.parent,
      named: this.host.workThatNames(id, unread),
      parentCalled: this.host.theStarterOnACard(who.parent, id, reads),
      lastEndedTurn: this.deps.store.lastEndedTurn(id, unread),
      // 🔴 **484 · the CONVERSATION's ask, not the turn's** — see {@link AgentCard.lastAskToStop}.
      // ⛔ A second store read rather than a field derived from the one above, because the row it
      // finds is precisely the row that one cannot reach.
      lastAskToStop: this.deps.store.lastAskToStop(id, unread),
      pieces: this.piecesOnTheCard(id, unread, ledger, workOut, seeHeldPiece),
      ...this.host.itsQueue(id),
      runsOn: this.whatACardSaysItRunsOn(id),
      rowsUnread: unread.count,
      ledgersSkipped: unread.ledgersSkipped,
    }
  }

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

  private piecesOnTheCard(
    sessionId: string,
    unread: RowsUnread,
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
