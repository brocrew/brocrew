import type { TakeBackOutcome } from './host-command-contracts'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { SendBlock } from './send-block'
import type { RuntimeHostDeps } from '../host-dependencies'
import type {
  FactsAQueueCarries,
  TheStopItsWordsAsked,
  NewBriefDelivery,
  Told,
} from '../message-records'
import { WorkReads } from '../work-reads'
import type { StateLedger, WorkOutOf, EndedPieceDetail } from '../work-records'
import {
  THE_APP_ITSELF,
  mayCommand,
  aPersonTypedIt,
  aPersonIsAsking,
  whoDidIt,
  sessionSpeakingAs,
  type Caller,
} from '../conversation-caller'
import type { RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import type { HeldPiece } from '../spawn-rails'
import {
  openWorkOf,
  pieceLine,
  type WorkClosedByAPerson,
  type WorkTakenBackByAPerson,
} from '../../../shared/piece-called'
import { type RuntimeEventMessage, type QueueOutcome } from '../../../shared/runtime-ipc'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { MailboxKind } from '../../../shared/conversation-events'
import type { WorkTakenBackEvent, WorkClosedEvent, StateWork } from '../../../shared/task-contracts'
import { rowsUnreadOnce } from '../../../shared/rows-unread'
import type { WaitingMessage, WorkRow } from '../../db/session-store'
import type { RowsUnread } from '../../../shared/rows-unread'
import type { ToolRefusal } from '../agent-tools'
import { resourcesSaid, type WhatMadeItFalse } from '../reply-rails'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import { givenByAConversation } from '../../../shared/tasks'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import type {
  PieceAConversationGave,
  PieceRow,
  WhatAConversationIsWaitingOn,
} from '../../../shared/task-contracts'
import { openQuestionsByWork } from '../../../shared/questions'
import type { LedgerWalk } from '../../../shared/question-contracts'
import { didIt } from '../../../shared/who-did-it'
import { type AppNotice } from '../../../shared/app-notice'
import type { WorkEdge } from '../../../shared/who-called-whom'
import type { ActedBy } from '../../../shared/who-did-it'
import type { QueuedMessage } from '../queued-message'
import {
  reasonSaid,
  ItsPlaceWasTaken,
  notTold,
  deliveryOf,
  type IntoItsLedger,
  type TheHeldMessagesCarrying,
  AStartAfterItsWordsWereKept,
  ItEndedBeforeItsNewBrief,
  type WhereHeldWordsWait,
  ITS_RECORD_WOULD_NOT_TAKE_IT,
  type Startable,
  type HowItWasTakenBack,
} from './deliveries'
import {
  type WordsForTheNextStart,
  type TheTurnOnAPiece,
  type WhoseTurnItIs,
  type HostedSession,
} from './hosted-session'
import { settledWithin } from './host-waits'
import { QUEUED_NEVER_TOLD } from './services-and-records'
import { type SessionSlot, onItsWayOut } from './session-slot'
import type { AcceptedAskReceipt } from './ask-handoffs'

/** A take-back that did not happen, and why. */
export type TakeBackRefused = Extract<TakeBackOutcome, { readonly ok: false }>

/** What a take-back writes with, once none of its refusals stands ({@link RuntimeHost.takeBackPiece}). */
export interface TakeBackReady {
  readonly ok: true
  readonly piece: PieceRow
  readonly by: Caller
  readonly asAgent: string | null
  readonly held: TheHeldMessagesCarrying
  readonly session: HostedSession | null
  readonly queued: boolean
  readonly itsTurn: TheTurnOnAPiece | null
  readonly briefNeverDelivered: boolean
  readonly endedQuestions: number
}

type PieceEndingsDeps = Pick<RuntimeHostDeps, 'store'>

/** What PieceEndings reaches in RuntimeHost, each read only when called. */
interface PieceEndingsHost {
  aPersonMayCloseIt(spelled: string): boolean
  aServiceMayTakeItsNext(conversation: string): void
  aStoppedConversation(sessionId: string): Startable | null
  addressOf(conversation: string): string
  commandedNow(target: { readonly ownerId: string | null; readonly commandedBy: string | null }): {
    readonly ownerId: string | null
    readonly commandedBy: string | null
  }
  deliverWhenItRuns<T>(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    /**
     * ⚑ What the caller said these words are — `null`: a brief or a new brief, which names its
     * piece.
     */
    _says: AgentMessageKind | null,
    /** ⚑ **D-017 · R10** — handed the conversation it goes to: the one that took its place, if any. */
    deliver: (to: string) => Promise<T>,
    messageAct?: string,
  ): Promise<T>
  endThePiece(owner: string, row: WorkTakenBackEvent | WorkClosedEvent): void
  heldBy(conversation: string): readonly HeldPiece[]
  heldTaskLines(held: readonly HeldPiece[], limit: number): readonly string[]
  holdUntilItStarts(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind?: MailboxKind,
    /** ⚑ Told where the words wait, and the id they are held under once they are held. */
    kept?: (where: WhereHeldWordsWait, id?: string) => void,
    /** ⚑ The id to hold them under, when holding them again must be the same message. */
    id?: string,
    /** Sender and attachment facts when an outbound message is held before starting. */
    left?: WordsForTheNextStart,
  ): void
  itIsAService(conversation: string): boolean
  itsGiversWaitMayHaveMoved(piece: string): void
  itsHolderStoppedWith(row: Pick<PieceRow, 'owner' | 'piece'>): boolean
  nameByItsWork(conversation: string): string
  oneWaitReadPerAnswer(
    unread?: RowsUnread,
    ledger?: (id: string) => StateLedger,
    workOut?: WorkOutOf<StateWork>,
  ): (id: string) => WhatAConversationIsWaitingOn
  pieceNamed(spelled: string): WorkRow | null
  publishOurs(
    session: HostedSession,
    event: Parameters<SendBlock['publishOurs']>[1],
    at?: number,
    moveHandoff?: object,
    personalHandover?: number,
    askReceipt?: AcceptedAskReceipt,
  ): void
  publishStateIfChanged(session: HostedSession): void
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
  queuedAtAService(piece: PieceRow): boolean
  rebuiltFromItsRow(row: WaitingMessage): QueuedMessage
  settlePieceBeforeUse(spelled: string): Promise<void>
  somethingIsOnItsWayTo(session: HostedSession): boolean
  stopTheTurnItWaitsBehind(
    session: HostedSession,
    waiting: QueuedMessage,
    by: Caller,
    personEndingMayStop?: boolean,
  ): TheStopItsWordsAsked
  takeBackTheHeldMessages(piece: PieceRow, held: TheHeldMessagesCarrying): boolean
  takeBackWhatALaterFactMadeFalse(piece: PieceAConversationGave, fact: WhatMadeItFalse): void
  takeQueued(session: HostedSession, queued: QueuedMessage): boolean
  takesADeliveryNow(sessionId: string): boolean
  theIdsItStandsFor(sessionId: string): readonly string[]
  theOneInItsPlace(sessionId: string): string
  thePieceItIsOn(service: string): PieceRow | null
  thePieceItIsOnFor(service: string, by: Caller): PieceRow | null
  theServiceOf(
    conversation: string,
    rootlessReading?: () => boolean | undefined,
  ): string | 'unknown' | null
  theWorkOnItsWayTo(session: HostedSession, giveUpAt: number): Promise<void>
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  whatToCallTheConversation(conversation: string): string
  writeIntoItsLedger(
    sessionId: string,
    row: IntoItsLedger,
    /** ⚑ **D-017 · R6** — told once the row is down, whenever that is. */
    landed?: () => void,
  ): void
  writeRecord<T>(sessionId: string, table: string, write: () => T): T
  writeThePiecesEnding(owner: string, row: WorkTakenBackEvent | WorkClosedEvent): () => void
  acceptedWithoutReceipt(): Map<string, Set<string>>
  deliveryWaitMs(): number
  heldAtAStop(): Map<string, QueuedMessage[]>
  interruptWaitMs(): number
  now(): () => number
  slots(): Map<string, SessionSlot>
  startupRepairs(): Set<string>
  stopsOnTheirWay(): Map<HostedSession, number>
  workReads(): WorkReads
}

/** Taking a piece back or closing it, and telling its owner, its giver and its holder what that did. */
export class PieceEndings {
  constructor(
    private readonly readDeps: () => PieceEndingsDeps,
    private readonly host: PieceEndingsHost,
  ) {}

  private get deps(): PieceEndingsDeps {
    return this.readDeps()
  }

  private get acceptedWithoutReceipt(): Map<string, Set<string>> {
    return this.host.acceptedWithoutReceipt()
  }

  private get deliveryWaitMs(): number {
    return this.host.deliveryWaitMs()
  }

  private get heldAtAStop(): Map<string, QueuedMessage[]> {
    return this.host.heldAtAStop()
  }

  private get interruptWaitMs(): number {
    return this.host.interruptWaitMs()
  }

  private get now(): () => number {
    return this.host.now()
  }

  private get slots(): Map<string, SessionSlot> {
    return this.host.slots()
  }

  private get startupRepairs(): Set<string> {
    return this.host.startupRepairs()
  }

  private get stopsOnTheirWay(): Map<HostedSession, number> {
    return this.host.stopsOnTheirWay()
  }

  private get workReads(): WorkReads {
    return this.host.workReads()
  }

  /**
   * 🔴 **Take a piece of work back** (429 as a task, HO-023 §4.3 + §5; one path since D-016).
   *
   * ## ⛔ It closes the piece and touches nothing else it does not have to
   *
   * **`422` §4, honoured line by line:** a take-back *"does **not** delete a session slot … or end
   * provider work by itself."* ⚑ An owner mid-turn on a piece taken back keeps running; what it may
   * no longer do is answer. Stale notices held for its original giver are taken back unread
   * ({@link takeBackWhatALaterFactMadeFalse}).
   *
   * ## ⚠️ The refusals, in the one order they may be asked in
   *
   *  1. **A named child piece** — a structural root has no ending. The person window has its own
   *     admission in {@link aPersonMayTakeItBack}.
   *  2. **already ended** — `answered`, `withdrawn` and `closed` take DIFFERENT words, because they
   *     are different claims about history.
   *  3. **the conversation holding it**, asked as a close asks it ({@link whereItsHolderStands}):
   *     out of reach, still starting, or a message carrying the piece on the wire — the one
   *     refusable condition here that CLEARS.
   *
   * ⛔ **Nothing durable is written above a refusal**, which is `replyToParent`'s ordering.
   *
   * ## 🔴 What it writes, in order
   *
   *  1. **Every held message carrying the piece comes back** — its brief, and any new brief —
   *     from the mailbox, from what a stop handed on ({@link heldAtAStop}), or from a stopped
   *     owner's still-open `message_queued` rows, so no start sends one
   *     ({@link takeBackTheHeldMessages}).
   *  2. **`work_taken_back`, into the OWNER's ledger** ({@link endThePiece}). ⚑ **The owner's
   *     questions about the piece end with it**: the questions fold ends them on this row (591's
   *     repair, folded rather than written — no row of their own), and they are counted before it
   *     is written so the answer can say how many.
   *  3. **The original giver's stale notices are taken back**, and the window is told work moved.
   *  4. A holder that received its first brief gets a notice with its next input. A tell that fails
   *     is logged and the withdrawal still stands.
   */
  async takeBackPiece(
    input: { readonly piece: string; readonly reason?: string },
    by: Caller,
  ): Promise<TakeBackOutcome> {
    if (this.startupRepairs.size > 0) await this.host.settlePieceBeforeUse(input.piece)
    const ready = this.aTakeBackReady(input.piece, by)
    if (!ready.ok) return ready.outcome
    const show = this.writeTheTakeBack(ready)
    const tookBackTheMessage = this.afterTheTakeBackIsDown(ready, show, true)
    return this.tellOfTheTakeBack(ready, tookBackTheMessage, input.reason, true)
  }

  /**
   * A take-back's refusals, asked in their one order, or what it writes with once none refuses.
   * ⛔ It writes nothing.
   */
  aTakeBackReady(
    spelled: string,
    by: Caller,
  ): TakeBackReady | { readonly ok: false; readonly outcome: TakeBackRefused } {
    const refused = (outcome: TakeBackRefused) => ({ ok: false as const, outcome })
    const asAgent = sessionSpeakingAs(by)
    const notFound = refused({ ok: false, refused: { rail: 'no-piece-by-that-name' } })
    if (asAgent === null && !this.aPersonMayTakeItBack(spelled, by)) return notFound
    const row = this.host.pieceNamed(spelled)
    if (row === null) return notFound
    if (row.parent === null) {
      return row.owner === asAgent
        ? refused({ ok: false, refused: { rail: 'that-is-your-own-work', label: row.label } })
        : notFound
    }
    const piece = this.deps.store.piecesOwnedBy(row.owner).find((one) => one.piece === row.piece)
    if (piece === undefined) return notFound
    if (!TASK_IS_OPEN[piece.state]) {
      const gaveIt =
        asAgent !== null &&
        row.givenBy !== null &&
        this.host.theIdsItStandsFor(asAgent).includes(row.givenBy)
      const ended = this.howThePieceEnded(
        piece,
        asAgent,
        gaveIt || (row.givenBy === null && row.owner === asAgent),
      )
      const readAt = this.now()
      if (piece.state === 'answered') {
        return refused({
          ok: false,
          refused: {
            rail: 'that-piece-was-already-answered',
            ended,
            readAt,
            outcome: piece.outcome,
            resources: piece.resources,
          },
        })
      }
      return refused({
        ok: false,
        refused: {
          rail:
            piece.state === 'closed'
              ? 'that-piece-was-already-closed'
              : 'that-piece-was-already-taken-back',
          ended,
          readAt,
        },
      })
    }
    const queued = this.host.queuedAtAService(piece)
    const stands = queued
      ? this.whereTheQueuedPieceStands(piece)
      : this.whereItsHolderStands(piece, by, (one) => this.aPersonMayTakeItBack(one, by))
    if (!stands.ok) {
      return stands.because === 'out-of-its-reach'
        ? notFound
        : refused({ ok: false, refused: { rail: stands.because, label: piece.label } })
    }
    const { session } = stands.held
    // ⚑ At a service, the turn working on this piece is asked to stop with it, in the same act: it
    // is read here, before anything is written, and asked once the piece has ended, if that turn
    // still runs.
    const itsTurn = queued ? null : this.theTurnOnThePieceItIsOn(piece, session)
    // A brief its provider took is delivered, though the receipt of it could not be written.
    const briefNeverDelivered =
      queued || (piece.briefHandedOver !== true && !this.itsBriefWasAccepted(piece))
    // 🔴 **591 · the owner's questions about this piece end with it** — counted from the one
    // derivation that also decides the waits ({@link openQuestionsByWork}), before the row that
    // ends them is written; the questions fold ends them on that row.
    const endedQuestions =
      openQuestionsByWork(
        this.deps.store.routedRequestsOf(piece.owner),
        this.deps.store.questionsRaisedIn(piece.owner),
      ).get(piece.piece)?.length ?? 0
    return {
      ok: true,
      piece,
      by,
      asAgent,
      held: stands.held,
      session,
      queued,
      itsTurn,
      briefNeverDelivered,
      endedQuestions,
    }
  }

  /** Whether the provider holding `piece` took its brief, though the receipt of it was not written. */
  itsBriefWasAccepted(piece: PieceRow): boolean {
    return (
      piece.messageId !== null &&
      this.acceptedWithoutReceipt.get(piece.owner)?.has(piece.messageId) === true
    )
  }

  /**
   * A take-back's row: `work_taken_back` into the OWNER's ledger ({@link writeThePiecesEnding}), in
   * its own transaction or in the caller's. Answers what to show once it is down.
   */
  writeTheTakeBack(ready: TakeBackReady): () => void {
    const takenBack: WorkTakenBackEvent = {
      type: 'work_taken_back',
      piece: ready.piece.piece,
      by: ready.asAgent,
      ...(ready.asAgent === null && !aPersonTypedIt(ready.by) ? { actor: whoDidIt(ready.by) } : {}),
    }
    return this.host.writeThePiecesEnding(ready.piece.owner, takenBack)
  }

  /**
   * Once a take-back's rows are down: shown, then every held message carrying the piece taken back,
   * then its giver's stale notices, when the giver stays, and every window told work moved.
   * Answers whether a held message was taken back.
   */
  afterTheTakeBackIsDown(ready: TakeBackReady, show: () => void, itsGiverStays: boolean): boolean {
    const { piece, session } = ready
    show()
    // ⛔ **After `work_taken_back`, never before**, as a close does it: a held brief's `cancelled`
    // ending settles the piece as withdrawn by nobody, and the row written after it is skipped on a
    // piece no longer open. ⚑ Every message still waiting that carries the piece: the brief, and any
    // new brief.
    const tookBackTheMessage = this.host.takeBackTheHeldMessages(piece, ready.held)
    // Retract the original giver's stale notices only for work a conversation gave.
    if (itsGiverStays && givenByAConversation(piece))
      this.host.takeBackWhatALaterFactMadeFalse(
        piece,
        aPersonTypedIt(ready.by) ? 'taken-back-by-person' : 'withdrawn',
      )
    // 🔴 **638 · work was TAKEN BACK** — a closing transition.
    this.host.theWorldMoved('work')
    if (session !== null) this.host.publishStateIfChanged(session)
    return tookBackTheMessage
  }

  /** What a take-back answers, once the holder, and the giver when it stays, are told. */
  async tellOfTheTakeBack(
    ready: TakeBackReady,
    tookBackTheMessage: boolean,
    reason: string | undefined,
    itsGiverStays: boolean,
  ): Promise<TakeBackOutcome> {
    const { piece, by, asAgent, briefNeverDelivered } = ready
    const taken = {
      ok: true as const,
      piece: piece.piece,
      label: piece.label,
      owner: piece.owner,
      tookBackTheMessage,
      endedQuestions: ready.endedQuestions,
      atAService: this.host.itIsAService(piece.owner),
      ...(briefNeverDelivered
        ? { briefNeverDelivered, delivery: 'not-delivered' as const, whyNotTold: QUEUED_NEVER_TOLD }
        : await this.tellItsOwnerItWasTakenBack(piece, asAgent, whoDidIt(by), reason)),
    }
    const notice = aPersonTypedIt(by) ? 'a-piece-a-person-took-back' : 'a-piece-taken-back'
    const theStop = {
      askedItsTurnToStop:
        ready.itsTurn !== null && this.itsNoticeAsksItsTurnToStop(piece, notice, by, ready.itsTurn),
    }
    // The ending stands even if the original giver cannot be told.
    if (itsGiverStays)
      void this.tellItsGiverThePieceEnded(
        piece,
        'took back',
        sessionSpeakingAs(by),
        whoDidIt(by),
        reason,
      )
    return { ...taken, ...theStop }
  }

  /**
   * A person takes back, from the window ({@link takeBackPiece}), a piece of work: the piece and whether its turn was asked to stop, or the
   * rail that refused it.
   */
  async takeBackForAPerson(spelled: string, by: Caller): Promise<WorkTakenBackByAPerson> {
    const taken = await this.takeBackPiece({ piece: spelled }, by)
    if (taken.ok) {
      return {
        ok: true,
        piece: taken.piece,
        label: taken.label,
        askedItsTurnToStop: taken.askedItsTurnToStop,
        ...(taken.briefNeverDelivered === true ? { briefNeverDelivered: true } : {}),
      }
    }
    const { rail } = taken.refused
    if (rail === 'that-conversation-has-not-started' || rail === 'that-work-is-being-sent') {
      return { ok: false, rail }
    }
    return { ok: false, rail: 'not-a-stopped-piece' }
  }

  async closeForAPerson(spelled: string, by: Caller): Promise<WorkClosedByAPerson> {
    if (this.startupRepairs.size > 0) await this.host.settlePieceBeforeUse(spelled)
    const notStopped = { ok: false, rail: 'not-a-stopped-piece' } as const
    if (!this.host.aPersonMayCloseIt(spelled)) return notStopped
    const row = this.host.pieceNamed(spelled)
    if (row === null) return notStopped
    const piece = this.deps.store.piecesOwnedBy(row.owner).find((one) => one.piece === row.piece)
    if (piece === undefined || !TASK_IS_OPEN[piece.state]) return notStopped
    const queued = this.host.queuedAtAService(piece)
    const stands = queued
      ? this.whereTheQueuedPieceStands(piece)
      : this.whereItsHolderStands(piece, by, (one) => this.host.aPersonMayCloseIt(one))
    if (!stands.ok) {
      return {
        ok: false,
        rail: stands.because === 'out-of-its-reach' ? 'not-a-stopped-piece' : stands.because,
      }
    }
    const itsTurn = queued ? null : this.theTurnOnThePieceItIsOn(piece, stands.held.session)
    const briefNeverDelivered = queued || piece.briefHandedOver !== true
    this.host.endThePiece(piece.owner, {
      type: 'work_closed',
      piece: piece.piece,
      by: sessionSpeakingAs(by),
      ...(sessionSpeakingAs(by) === null && !aPersonTypedIt(by) ? { actor: whoDidIt(by) } : {}),
    })
    // ⛔ After `work_closed`, never before, as a giver's close takes them back.
    this.host.takeBackTheHeldMessages(piece, stands.held)
    // ⚑ Work a person gave has no giver holding notices about it.
    if (givenByAConversation(piece))
      this.host.takeBackWhatALaterFactMadeFalse(
        piece,
        aPersonTypedIt(by) ? 'taken-back-by-person' : 'closed',
      )
    this.host.theWorldMoved('work')
    const live = this.slots.get(piece.owner)?.session ?? null
    if (live !== null) this.host.publishStateIfChanged(live)
    if (!briefNeverDelivered)
      await this.tellItsOwnerItWasClosed(piece, sessionSpeakingAs(by), whoDidIt(by))
    const askedItsTurnToStop =
      itsTurn !== null &&
      this.itsNoticeAsksItsTurnToStop(
        piece,
        aPersonTypedIt(by) ? 'a-piece-a-person-closed' : 'a-piece-closed',
        by,
        itsTurn,
      )
    // ⚑ Not waited for, as a person's take-back's tell is not: the close stands either way.
    void this.tellItsGiverThePieceEnded(piece, 'closed', sessionSpeakingAs(by), whoDidIt(by))
    return {
      ok: true,
      piece: piece.piece,
      label: piece.label,
      askedItsTurnToStop,
      ...(briefNeverDelivered ? { briefNeverDelivered } : {}),
    }
  }

  aPersonMayTakeItBack(spelled: string, by?: Caller): boolean {
    if (by !== undefined && aPersonIsAsking(by)) return this.host.aPersonMayCloseIt(spelled)
    const row = this.host.pieceNamed(spelled)
    if (row === null || row.givenBy === null) return false
    if (this.host.itsHolderStoppedWith(row)) return true
    return this.thePieceAServiceIsOn(row.owner) === row.piece
  }

  /** The piece `owner`, a service of known kind, is on; `null` for none or any other conversation. */
  thePieceAServiceIsOn(owner: string): string | null {
    const service = this.host.theServiceOf(owner)
    if (service === null || service === 'unknown') return null
    return this.host.thePieceItIsOn(owner)?.piece ?? null
  }

  markedForAPerson(edges: LedgerWalk<WorkEdge>): LedgerWalk<WorkEdge> {
    return {
      ...edges,
      rows: edges.rows.map((edge) =>
        TASK_IS_OPEN[edge.state] ? { ...edge, aPersonMayTakeItBack: true as const } : edge,
      ),
    }
  }

  /** `endedBy` is the conversation that ended it, or `null` for anyone else, whom `actor` names. */
  async tellItsGiverThePieceEnded(
    piece: PieceRow,
    act: 'took back' | 'closed',
    endedBy: string | null,
    actor: ActedBy,
    reason?: string,
  ): Promise<void> {
    if (piece.giver === null) return
    const giver = this.host.theOneInItsPlace(piece.giver)
    if (endedBy === piece.giver || endedBy === giver) return
    const who =
      endedBy === null
        ? actor.who === 'a-person'
          ? 'A person'
          : didIt(actor)
        : this.host.whatToCallTheConversation(endedBy)
    const text = `${who} ${act} ${pieceLine(piece.label, piece.title)}. It is no longer owed: do not wait for its answer. ${reasonSaid(reason)}`
    const notices =
      endedBy === null
        ? ({
            closed: 'a-piece-it-gave-a-person-closed',
            'took back': 'a-piece-it-gave-a-person-took-back',
          } as const)
        : ({ closed: 'a-piece-it-gave-closed', 'took back': 'a-piece-it-gave-taken-back' } as const)
    const facts = {
      appNotice: notices[act],
      aboutPiece: { piece: piece.piece, label: piece.label },
    } as const
    const told = await this.holdANoticeForItsNextInput(giver, text, facts)
    if (told.delivery === 'not-delivered') {
      console.warn(
        `runtime host could not keep ending notice for ${giver} on ${piece.label}: ${told.whyNotTold}`,
      )
    }
  }

  /**
   * The turn of the service holding `piece` that works on it, read before its ending is written: the
   * life it runs in, and how many of that life's turns had ended. `null` when the service is not on
   * `piece`, runs no turn, and for any other conversation.
   */
  theTurnOnThePieceItIsOn(piece: PieceRow, session: HostedSession | null): TheTurnOnAPiece | null {
    if (session === null || !this.host.itIsAService(piece.owner)) return null
    if (this.host.theServiceOf(piece.owner) === 'unknown') return null
    if (this.host.thePieceItIsOn(piece.owner)?.piece !== piece.piece) return null
    if (!this.itsTurnIsThePieces(session, piece)) return null
    const status = session.handle.status()
    const runs =
      status === 'working' ||
      status === 'waiting_permission' ||
      session.turnOpened ||
      session.flushing !== null ||
      session.handingOver.length > 0
    return runs ? { life: session, turnsEnded: session.turnsEnded } : null
  }

  /**
   * Whether the turn `session` runs may be `piece`'s: its words name that piece alone, or nothing.
   * ⛔ Not a turn with a person's own words in it ({@link aPersonsOwnWords}), which is theirs, nor
   * one whose words name another piece.
   */
  itsTurnIsThePieces(session: HostedSession, piece: PieceRow): boolean {
    const whose = session.itsTurnIs
    return !whose.aPersons && whose.names.every((one) => one === piece.piece)
  }

  /**
   * Words are handed over to `session`'s provider for a turn `whose` describes. ⚑ When its provider
   * runs no turn as they go, they open the one it runs next; else they are joined to the turn it
   * runs, which either stays that turn, the send refused because it runs one, or takes them in, as a
   * burst its provider began does. ⚑ Words that asked the turn before them to stop name its pieces
   * too. Returns the record it replaced, to put back when nothing could be handed over.
   */
  aTurnIsHandedOver(
    session: HostedSession,
    whose: WhoseTurnItIs,
    askedForTheStop: boolean,
    /** Whether its provider runs no turn as the words go, asked before the call that hands them over. */
    nothingRuns: boolean = session.handle.status() === 'idle',
  ): WhoseTurnItIs {
    session.personalHandover++
    session.personalWorkTurn = null
    const before = session.itsTurnIs
    const names = [...new Set([...before.names, ...whose.names])]
    session.itsTurnIs = !nothingRuns
      ? { aPersons: before.aPersons || whose.aPersons, names }
      : askedForTheStop
        ? { aPersons: whose.aPersons, names }
        : whose
    return before
  }

  /**
   * The notice of `piece`'s ending, held for the service behind the turn working on it, asks that
   * turn to stop, on the rails a held message's stop has ({@link stopTheTurnItWaitsBehind}): a card
   * a person or another conversation answers holds it; one the caller `by` itself is owed does not.
   * An ending by the holder itself leaves its turn running.
   * Whether it was asked, or had been. ⛔ Only of `itsTurn`, the turn read before the ending: once
   * that turn has ended, the turn running is another's.
   */
  itsNoticeAsksItsTurnToStop(
    piece: PieceRow,
    notice: AppNotice,
    by: Caller,
    itsTurn: TheTurnOnAPiece,
  ): boolean {
    const session = itsTurn.life
    if (sessionSpeakingAs(by) === piece.owner || this.slots.get(piece.owner)?.session !== session) {
      return false
    }
    if (session.turnsEnded !== itsTurn.turnsEnded || !this.itsTurnIsThePieces(session, piece)) {
      return false
    }
    const held = session.noticesForItsNextInput.find(
      (one) => one.authorship.appNotice === notice && one.drives === piece.piece,
    )
    if (held === undefined) return false
    const asked = this.host.stopTheTurnItWaitsBehind(session, held, by, true).stop
    if (asked !== 'asked' && asked !== 'already-asked') return false
    // ⚑ Its piece has ended, so the stop is an explicit one, as a person's Stop is: every command
    // that turn started ends.
    session.handle.endEverythingTheTurnStarted?.()
    return true
  }

  /**
   * A service's next piece waits until a stop asked of `session` is answered, or until the bound a
   * stop is waited for passes: a provider that answers a stop late ends whatever turn is open then.
   * ⚑ Claude's own wait for that answer has the same bound, and begins first, as the stop is asked.
   */
  itsNextPieceWaitsForTheStop(session: HostedSession, stop: Promise<void>): void {
    try {
      if (!this.host.itIsAService(session.id)) return
    } catch (error) {
      // ⚑ Counted where it can't be told: at any other conversation the count is never read.
      console.warn(
        `runtime host could not ask whether ${session.id} is a service: ${errorMessage(error)}`,
      )
    }
    this.stopsOnTheirWay.set(session, (this.stopsOnTheirWay.get(session) ?? 0) + 1)
    void settledWithin(stop, this.interruptWaitMs).then(() => {
      const left = (this.stopsOnTheirWay.get(session) ?? 1) - 1
      if (left > 0) this.stopsOnTheirWay.set(session, left)
      else this.stopsOnTheirWay.delete(session)
      this.host.aServiceMayTakeItsNext(session.id)
    })
  }

  howThePieceEnded(
    piece: PieceRow,
    caller: string | null,
    yoursToRetitle: boolean,
  ): EndedPieceDetail {
    const actor = piece.endedByActor
    const endedBy = caller !== null && actor?.who === 'an-agent' ? actor.agent : piece.endedBy
    return {
      piece: piece.piece,
      label: piece.label,
      state: piece.state,
      ...(piece.endedAt === null ? {} : { at: piece.endedAt }),
      ...(endedBy === null
        ? {}
        : caller !== null && this.host.theIdsItStandsFor(caller).includes(endedBy)
          ? { endedByYou: true as const }
          : { called: this.host.whatToCallTheConversation(endedBy) }),
      yoursToRetitle,
      ...(caller === null
        ? {}
        : {
            nextSteps: {
              title: piece.title,
              outcome: piece.outcome,
              actor,
              heldByCaller: piece.owner === caller,
              address:
                yoursToRetitle && piece.owner !== caller ? this.host.addressOf(piece.owner) : null,
              heldTasks: this.host.heldTaskLines(
                this.host.heldBy(caller).filter((task) => task.received),
                3,
              ),
            },
          }),
    }
  }

  /**
   * 🔴 **D-016 · plan ruling 8 — tell the owner its piece was taken back**, and wake it to hear it.
   *
   * The notice names who took the piece back and gives their reason when supplied. Open children
   * stay with the holder.
   *
   * ⛔ **Only to the conversation holding it** ({@link toItsHolderAlone}), and `not-delivered`
   * otherwise. ⚑ **D-022 · R3 — the answer says what reached it**: `sent`, or `held` until its turn
   * ends. ⚠️ A tell that fails is logged and answered `not-delivered`; the take-back stands.
   */
  async tellItsOwnerItWasTakenBack(
    piece: PieceRow,
    endedBy: string | null,
    actor?: ActedBy,
    reason?: string,
  ): Promise<Told> {
    // ⚑ `null`: a person took it back.
    const text = [
      endedBy === null
        ? `${actor === undefined || actor.who === 'a-person' ? 'A person' : didIt(actor)} took back ${pieceLine(piece.label, piece.title)}. Stop working on it and do not reply_to_parent about it.`
        : `${this.host.whatToCallTheConversation(endedBy)} took back ${pieceLine(piece.label, piece.title)}. Stop working on it and do not reply_to_parent about it.`,
      reasonSaid(reason),
      ...this.itsOpenPiecesAreStillYours(piece),
    ].join(' ')
    try {
      if (endedBy === null && (actor === undefined || actor.who === 'a-person')) {
        return await this.aNoticeForItsHolder(piece, text, 'a-piece-a-person-took-back')
      }
      return await this.aNoticeForItsHolder(piece, text, 'a-piece-taken-back')
    } catch (error) {
      console.warn(
        `runtime host could not tell ${piece.owner} that ${piece.label} was taken back: ${errorMessage(error)}`,
      )
      return notTold(error)
    }
  }

  /**
   * Tell the owner who closed its piece and the reason, if supplied,
   * and wake it to hear it — {@link tellItsOwnerItWasTakenBack}'s shape exactly: an app notice
   * (`a-piece-closed`, `a-piece-a-person-closed`) that says what to stop and what is still its own,
   * only to the conversation holding it ({@link toItsHolderAlone}), answered by what reached it
   * (D-022 · R3), and a tell that fails is logged and answered `not-delivered`; the close stands.
   */
  async tellItsOwnerItWasClosed(
    piece: PieceRow,
    endedBy: string | null,
    actor?: ActedBy,
    reason?: string,
  ): Promise<Told> {
    const named = pieceLine(piece.label, piece.title)
    const words =
      endedBy === null
        ? `${actor === undefined || actor.who === 'a-person' ? 'A person' : didIt(actor)} closed ${named}: its reply is no longer owed. Stop working on it and do not reply_to_parent about it.`
        : `${this.host.whatToCallTheConversation(endedBy)}, ${this.host.nameByItsWork(endedBy)}, closed your task ${named}. ${reasonSaid(reason)} It keeps its outcome; stop work on it.`
    const text = [
      endedBy === null ? `${words} ${reasonSaid(reason)}` : words,
      ...this.itsOpenPiecesAreStillYours(piece),
    ].join(' ')
    try {
      return await this.aNoticeForItsHolder(
        piece,
        text,
        endedBy === null && (actor === undefined || actor.who === 'a-person')
          ? 'a-piece-a-person-closed'
          : 'a-piece-closed',
      )
    } catch (error) {
      console.warn(
        `runtime host could not tell ${piece.owner} that ${piece.label} was closed: ${errorMessage(error)}`,
      )
      return notTold(error)
    }
  }

  /**
   * 🔴 **D-016 · R2 — tell the owner its giver added inputs to its piece**, by id and name, so it can
   * read each with `read_document`. ⚑ An app notice (`inputs-added-to-a-piece`), only to the
   * conversation holding it ({@link toItsHolderAlone}), answered by what reached it (D-022 · R3); a
   * tell that fails is logged and answered `not-delivered`, and the files stay kept — the piece's
   * record lists them.
   */
  async tellItsOwnerOfItsInputs(
    piece: Pick<PieceRow, 'piece' | 'label' | 'owner'> & { readonly title: string | null },
    giver: string,
    inputs: readonly { readonly resource: string; readonly name: string }[],
  ): Promise<Told> {
    const text = `${this.host.whatToCallTheConversation(giver)} added files to ${pieceLine(piece.label, piece.title)}. ${resourcesSaid('Its new inputs', inputs)}`
    // ⛔ Only to the conversation holding it, never to one that took its place (D-016 · R11). Asked
    // once, here: replacements are read only at startup and only shrink (`replacedBy`), so none
    // can appear while the notice is on its way.
    if (this.host.theOneInItsPlace(piece.owner) !== piece.owner) return deliveryOf(null)
    const facts = {
      appNotice: 'inputs-added-to-a-piece' as const,
      aboutPiece: { piece: piece.piece, label: piece.label },
    }
    try {
      return deliveryOf(
        await this.host.queueMessage(piece.owner, text, THE_APP_ITSELF, [], 'notice', facts),
      )
    } catch (error) {
      // ⚑ Card 103 · kept before a start that failed: the holder's next start reads it.
      if (error instanceof AStartAfterItsWordsWereKept)
        return deliveryOf({ outcome: 'queued', messageId: error.messageId })
      console.warn(
        `runtime host could not tell ${piece.owner} of the new inputs of ${piece.label}: ${errorMessage(error)}`,
      )
      return notTold(error)
    }
  }

  /**
   * 🔴 **D-016 · R1 — hand the owner a piece's new brief**, in its giver's words — only to the
   * conversation holding it ({@link toItsHolderAlone}), which wakes it (D-017). ⚑ `says` is `null`,
   * as for a give: no `message_sent` receipt; {@link TurnFacts.rebriefing}
   * names the piece, so the owner reads the words as its giver's.
   *
   * 🔴 **703 · a new brief that REACHED its holder makes false what its giver still holds about the
   * work** — *"…is not being worked on"*: the holder is running on it
   * ({@link takeBackWhatALaterFactMadeFalse}, `'rebriefed'`), `message_agent`'s rule for the giver's
   * message about the work. ⛔ **Sent, never held**: a held brief has reached nobody, and the push
   * is still true.
   *
   * 🔴 **D-022 · R1 — a new brief of a piece whose give still waits RIDES that give**
   * (`withItsGive`, asked by {@link updateWork} as it wrote the row): nothing is queued, since the
   * give's send reads the newest brief ({@link runFlush}). ⚑ It still reaches the holder through
   * {@link toItsHolderAlone}, so a stopped owner is woken and its start sends the give — ⚑ and the
   * answer is where that give stands once what was on its way there has gone
   * ({@link whereTheGiveItRidesStands}): `sent` when it went out as the holder's turn now, carrying
   * the new brief; `with-its-give` only while it is still held — for a turn to end, or (D-027)
   * behind a person's command held before it.
   *
   * 🔴 **R2 — a piece that ended while the words were on their way** — in the holder's line, or
   * before they were held — is given no new brief: `after-it-ended`, and the giver reads that any
   * answer it got is to the brief before.
   *
   * ⚠️ A tell that fails is logged and answered `not-delivered`; the new brief stands — its owner
   * reads it in `list_tasks`.
   */
  async tellItsOwnerItsNewBrief(
    piece: PieceAConversationGave,
    brief: string,
    by: Caller,
    withItsGive: boolean,
  ): Promise<Told<NewBriefDelivery>> {
    try {
      // 🔴 R1 — the give it rides carries it: nothing is queued, and the answer is that give's.
      if (withItsGive) {
        const delivered = await this.toItsHolderAlone(piece, brief, by, null, (to) =>
          this.whereTheGiveItRidesStands(to, piece),
        )
        if (delivered === null) return deliveryOf(null)
        if (delivered.outcome === 'sent') {
          this.host.takeBackWhatALaterFactMadeFalse(piece, 'rebriefed')
          return { delivery: 'sent' }
        }
        return { delivery: 'with-its-give' }
      }
      if (this.host.theOneInItsPlace(piece.owner) !== piece.owner) return deliveryOf(null)
      // 🔴 R2 — a piece that has ended is given no new brief.
      if (this.itHasEnded(piece.owner, piece.piece)) return { delivery: 'after-it-ended' }
      // Held for the holder's next input, in its giver's words: nothing starts it to deliver it, and
      // the flush that carries it ends it unsent if the piece ends first.
      const held = await new Promise<Told<NewBriefDelivery>>((resolve) => {
        this.host.holdUntilItStarts(
          piece.owner,
          brief,
          {},
          'work',
          (where) =>
            resolve(
              where === 'nowhere'
                ? { delivery: 'not-delivered', whyNotTold: ITS_RECORD_WOULD_NOT_TAKE_IT }
                : { delivery: 'held' },
            ),
          undefined,
          { by, attachments: [], rebriefs: { piece: piece.piece, label: piece.label } },
        )
      })
      // ⚑ **R2 — held for a piece that ended while the words were on their way**: the flush ends
      // them unsent ({@link whyItNoLongerGoes}), and this answer is where the giver reads it.
      return held.delivery === 'held' && this.itHasEnded(piece.owner, piece.piece)
        ? { delivery: 'after-it-ended' }
        : held
    } catch (error) {
      if (error instanceof ItEndedBeforeItsNewBrief) return { delivery: 'after-it-ended' }
      console.warn(
        `runtime host could not hand ${piece.owner} the new brief of ${piece.label}: ${errorMessage(error)}`,
      )
      return notTold(error)
    }
  }

  /**
   * ⚑ **D-022 · R2 — has this piece of the holder's ended** (answered, taken back or closed)?
   * ⚠️ A ledger that cannot be read answers `false` (warned), as {@link whyItNoLongerGoes} does:
   * saying a true thing late beats losing it.
   */
  itHasEnded(holder: string, piece: string): boolean {
    try {
      const row = this.deps.store.piecesOwnedBy(holder).find((one) => one.piece === piece)
      return row !== undefined && !TASK_IS_OPEN[row.state]
    } catch (error) {
      console.warn(
        `runtime host could not ask whether ${piece} of ${holder} has ended: ${errorMessage(error)}`,
      )
      return false
    }
  }

  /**
   * 🔴 **D-022 · R1 — where the give a new brief rides stands, as the words reach its holder** — so
   * the answer says what really happened (R3). ⚑ **What is already on its way there is waited out
   * first**, as {@link queueAs} waits before it decides: a woken holder's start flushes what waited
   * for it ({@link putBackWhatWaitedForThisStart}), and a free one's flush may have begun on the
   * give — each reads the newest brief as its handover begins ({@link runFlush}). Then, in order:
   *  1. its piece has ended — it is given no new brief (R2), and its give ends unsent;
   *  2. the give still waits ({@link itsGiveStillWaits}) — for the holder's turn to end, or
   *     (D-027) behind a person's command held before it: `queued`, as that message;
   *  3. ⚠️ its piece stalled because its give was never sent (a stop that cut its handover) — a
   *     telling that failed;
   *  4. otherwise it is being handed over, or it went: `sent`, the holder's turn now, carrying the
   *     new brief.
   */
  async whereTheGiveItRidesStands(holder: string, piece: PieceRow): Promise<QueueOutcome> {
    const session = this.slots.get(holder)?.session ?? null
    if (session !== null) {
      const giveUpAt = Date.now() + this.deliveryWaitMs
      while (this.host.somethingIsOnItsWayTo(session) && Date.now() < giveUpAt) {
        await this.host.theWorkOnItsWayTo(session, giveUpAt)
      }
    }
    if (this.itHasEnded(holder, piece.piece)) throw new ItEndedBeforeItsNewBrief()
    const give = piece.messageId
    if (give !== null && this.itsGiveStillWaits(piece)) {
      return { outcome: 'queued', messageId: give }
    }
    const now = this.deps.store.piecesOwnedBy(holder).find((one) => one.piece === piece.piece)
    if (now?.stalledBecause === 'message_never_sent') {
      throw new Error(`the give of ${piece.label} ended without being sent`)
    }
    return { outcome: 'sent' }
  }

  /**
   * ⚑ **D-016 · an app notice about a piece, to the conversation holding it** — what
   * {@link queueMessage} makes of this app's words ({@link THE_APP_ITSELF}, `notice`, no declared
   * kind), delivered by {@link toItsHolderAlone}. ⚑ **Commit 6 · R4** — it names the piece, so its
   * turn drives that piece and no other.
   */
  /** A notice about a piece for the conversation holding it, held for its next ordinary input. */
  aNoticeForItsHolder(
    piece: Pick<PieceRow, 'piece' | 'owner' | 'label'>,
    text: string,
    appNotice: AppNotice,
  ): Promise<Told> {
    if (this.host.theOneInItsPlace(piece.owner) !== piece.owner)
      return Promise.resolve(deliveryOf(null))
    return this.holdANoticeForItsNextInput(piece.owner, text, {
      appNotice,
      aboutPiece: { piece: piece.piece, label: piece.label },
    })
  }

  /**
   * Hold a notice for a conversation's next ordinary input: recorded at once, and nothing is
   * started to deliver it. Answers `held`, or `not-delivered` when its record would not take it.
   */
  holdANoticeForItsNextInput(
    conversation: string,
    text: string,
    facts: FactsAQueueCarries,
  ): Promise<Told> {
    return new Promise((resolve) => {
      try {
        this.host.holdUntilItStarts(conversation, text, facts, 'notice', (where) => {
          resolve(
            where === 'nowhere'
              ? { delivery: 'not-delivered', whyNotTold: ITS_RECORD_WOULD_NOT_TAKE_IT }
              : { delivery: 'held' },
          )
        })
      } catch (error) {
        console.warn(
          `runtime host could not hold a notice for ${conversation}: ${errorMessage(error)}`,
        )
        resolve(notTold(error))
      }
    })
  }

  /**
   * 🔴 **D-016 · words about a piece, to the conversation holding it and to no other** (spec D27) —
   * a new brief riding a give that still waits (card 103: the rest are kept first, or held for its
   * next input). ⚑ {@link queueMessage}'s two
   * branches: straight in when it takes a delivery now, a stop under the handover waited out and it
   * started again; otherwise {@link deliverWhenItRuns}, which wakes it (D-017).
   *
   * ⛔ **Never to a conversation that took its place** — before the words go (`null`: nothing is
   * sent), or at a start the words wait for, the first or one after a stop under the handover (a
   * rejection, which the teller logs): that one never held the piece (R11), and a piece never
   * changes owner. ⚑ So the guard is the delivery itself, handed to both branches and to the
   * restart ({@link queueAs}' `onAStop`), and every conversation the words could reach is asked
   * it. ⚑ **D-022 — what reaching the holder does is the teller's** (`atTheHolder`), called only
   * inside that guard: the words queued as they find it, or — a new brief riding a give that still
   * waits — nothing queued.
   */
  async toItsHolderAlone(
    piece: Pick<PieceRow, 'owner' | 'label'>,
    text: string,
    by: Caller,
    says: AgentMessageKind | null,
    /**
     * ⚑ **D-022 — what reaching the holder does**: the words queued as they find it, or — a new brief
     * riding a give that still waits — nothing queued (R1). Handed the holder, and the restart for a
     * stop under a straight-in delivery.
     */
    atTheHolder: (
      holder: string,
      onAStop?: (to: string) => Promise<QueueOutcome>,
    ) => Promise<QueueOutcome>,
  ): Promise<QueueOutcome | null> {
    const holder = piece.owner
    if (this.host.theOneInItsPlace(holder) !== holder) return null
    const deliver = (
      to: string,
      onAStop?: (to: string) => Promise<QueueOutcome>,
    ): Promise<QueueOutcome> =>
      to === holder
        ? atTheHolder(to, onAStop)
        : Promise.reject(new ItsPlaceWasTaken(to, holder, piece.label))
    const started = (address: string): Promise<QueueOutcome> =>
      this.host.deliverWhenItRuns(address, text, by, [], says, (to) => deliver(to))
    return this.host.takesADeliveryNow(holder) ? deliver(holder, started) : started(holder)
  }

  /**
   * ⚑ **D-016 · the line a take-back and a close share about a piece's open children** (spec D9) —
   * they stay with the owner, and it may take each back or close it. `[]` when none is open.
   */
  itsOpenPiecesAreStillYours(piece: PieceRow): readonly string[] {
    const stillOpen = openWorkOf(
      this.workReads.childrenOnTheRecord(
        piece.piece,
        this.host.oneWaitReadPerAnswer(),
        rowsUnreadOnce(),
      ),
    ).map((child) => child.label)
    return stillOpen.length === 0
      ? []
      : [
          `Its open pieces ${stillOpen.join(', ')} are still yours: take each back with withdraw_task, or close it with update_work, if it is no longer needed.`,
        ]
  }

  /**
   * 🔴 **D-016 · where the conversation holding a piece stands, asked in ONE order for a take-back
   * and a close** — and, when both may go on, every held message that carries the piece.
   *
   *  1. The holder must still exist. The person window keeps its own admission. A conversation
   *     can end a named child piece whether or not it can command the holder.
   *  2. 🔴 **657 · a launch in flight is not a stopped owner** (`650` F4): the piece is real and the
   *     identical call acts once the launch lands. ⚠️ **A reservation being CLOSED stays in the
   *     fold** — it will never come up — which is `message_agent`'s ruling at this door.
   *  3. ⛔ **A message carrying the piece is in a mailbox that is flushing** — `cancelQueuedMessage`'s
   *     shipped ruling, carried up to these doors: a flush in flight cannot be cancelled, and taking
   *     the message out here would NOT stop it.
   *
   * ⛔ **It writes nothing**: each door maps the first answer to its own word, and takes the held
   * messages back ({@link takeBackTheHeldMessages}) in its own order.
   */
  whereItsHolderStands(
    piece: PieceRow,
    by: Caller,
    /** Whether a person may end it here: take it back, unless the door says otherwise. */
    aPersonMayEndIt: (spelled: string, by: Caller) => boolean = (spelled) =>
      this.aPersonMayTakeItBack(spelled),
  ):
    | { readonly ok: true; readonly held: TheHeldMessagesCarrying }
    | {
        readonly ok: false
        readonly because:
          | 'out-of-its-reach'
          | Extract<ToolRefusal, 'that-conversation-has-not-started' | 'that-work-is-being-sent'>
      } {
    const slot = this.slots.get(piece.owner)
    const target = slot ?? this.host.aStoppedConversation(piece.owner)
    if (
      target === undefined ||
      target === null ||
      (sessionSpeakingAs(by) === null &&
        !mayCommand(this.host.commandedNow(target), by) &&
        this.host.thePieceItIsOnFor(piece.owner, by)?.piece !== piece.piece &&
        !aPersonMayEndIt(piece.piece, by))
    ) {
      return { ok: false, because: 'out-of-its-reach' }
    }
    if (slot !== undefined && slot.session === null) {
      return {
        ok: false,
        because: onItsWayOut(slot) ? 'out-of-its-reach' : 'that-conversation-has-not-started',
      }
    }
    const held = this.theHeldMessagesCarrying(piece, slot)
    if (held.inTheMailbox.length > 0 && held.session?.flushing != null) {
      return { ok: false, because: 'that-work-is-being-sent' }
    }
    return { ok: true, held }
  }

  /**
   * Where a piece queued at a service stands for a take-back or close, with no reach to the
   * service needed. ⛔ Once its brief is held for the service, {@link whereItsHolderStands}'s two
   * refusals: a start under way may still hand it over, and a flush in flight can't be called back.
   */
  whereTheQueuedPieceStands(piece: PieceRow):
    | { readonly ok: true; readonly held: TheHeldMessagesCarrying }
    | {
        readonly ok: false
        readonly because: Extract<
          ToolRefusal,
          'that-conversation-has-not-started' | 'that-work-is-being-sent'
        >
      } {
    const slot = this.slots.get(piece.owner)
    const held = this.theHeldMessagesCarrying(piece, slot)
    if (held.inTheMailbox.length + held.handedOn.length + held.waiting.length === 0) {
      return { ok: true, held }
    }
    if (slot !== undefined && slot.session === null && !onItsWayOut(slot)) {
      return { ok: false, because: 'that-conversation-has-not-started' }
    }
    if (held.inTheMailbox.length > 0 && held.session?.flushing != null) {
      return { ok: false, because: 'that-work-is-being-sent' }
    }
    return { ok: true, held }
  }

  /**
   * 🔴 **D-016 · every held message that carries one piece** — its brief, and any new brief, wherever
   * it waits (spec D14). ⚑ A running owner's mailbox, and what a stop in flight handed on
   * ({@link heldAtAStop}); ⚑ a stopped owner's: what a stop in this run handed on, and every
   * `message_queued` row of its with no ending that names the piece. ⚠️ A ledger that cannot be read
   * finds what this run holds.
   */
  theHeldMessagesCarrying(piece: PieceRow, slot: SessionSlot | undefined): TheHeldMessagesCarrying {
    const carries = (one: { readonly piece?: string }): boolean => one.piece === piece.piece
    const session = slot?.session ?? null
    if (slot !== undefined && session !== null) {
      const inTheMailbox = session.mailbox.filter(carries)
      // ⚑ **D-017 · R3 — a conversation on its way out has handed what it held on** to its next
      // start, so a message is taken back from there and that start never sends it.
      const handedOn = onItsWayOut(slot)
        ? (this.heldAtAStop.get(slot.id) ?? []).filter(
            (one) => carries(one) && !inTheMailbox.some((held) => held.id === one.id),
          )
        : []
      return { session, inTheMailbox, handedOn, waiting: [] }
    }
    const waiting = new Set(
      (this.heldAtAStop.get(piece.owner) ?? []).filter(carries).map((one) => one.id),
    )
    try {
      for (const row of this.deps.store.messagesWaitingIn(piece.owner)) {
        if (carries(row)) waiting.add(row.messageId)
      }
    } catch (error) {
      console.warn(
        `runtime host could not read what waits for ${piece.owner}'s next start: ${errorMessage(error)}`,
      )
    }
    return { session: null, inTheMailbox: [], handedOn: [], waiting: [...waiting] }
  }

  /**
   * 🔴 **D-022 · R1 — does the give of this piece still wait to be sent, where its send will read the
   * piece's brief AFTER this moment?** Its own message ({@link PieceRow.messageId}): in its owner's
   * mailbox and not being handed over, handed on by a stop to its next start ({@link heldAtAStop}),
   * or — its owner not registered — an open `message_queued` row
   * ({@link SessionStore.messagesWaitingIn}). ⛔ **Not one being handed over**: its words were read as
   * the handover began ({@link runFlush}). ⚠️ A ledger that cannot be read answers `false` (warned):
   * the new brief then goes as a message of its own — a repeat at worst, never a loss.
   *
   * ⚑ **Asked three times, of one fact**: by a new brief as its row is written ({@link updateWork}),
   * by its answer once the words reach the holder ({@link whereTheGiveItRidesStands}), and — R4 — by
   * what a caller holds ({@link heldBy}): a piece whose give still waits has not reached it. ⛔ Not
   * the fold's `waiting`, which a restart's first turn can read `working` while the give still
   * waits behind it.
   */
  itsGiveStillWaits(piece: PieceRow): boolean {
    const id = piece.messageId
    if (id === null) return false
    if (this.host.queuedAtAService(piece)) return true
    const session = this.slots.get(piece.owner)?.session ?? null
    const inTheMailbox = session?.mailbox.find((one) => one.id === id)
    if (inTheMailbox !== undefined) return session?.handingOver.includes(inTheMailbox) !== true
    if ((this.heldAtAStop.get(piece.owner) ?? []).some((one) => one.id === id)) return true
    if (session !== null) return false
    try {
      return this.deps.store.messagesWaitingIn(piece.owner).some((one) => one.messageId === id)
    } catch (error) {
      console.warn(
        `runtime host could not read what waits for ${piece.owner}: ${errorMessage(error)}`,
      )
      return false
    }
  }

  /**
   * 🔴 **D-016 · take back what {@link theHeldMessagesCarrying} found** — each through the helper a
   * take-back always used: {@link takeQueuedBack} for a running owner, and a `cancelled` ending
   * written into a stopped owner's ledger for what waits for its start. ⚑ Whether any was taken —
   * computed from what happened. ⛔ **Only a message still WAITING is taken back**: a piece keeps
   * its `messageId` after its brief goes out, so a brief already SENT is never given a second
   * ending.
   */
  takeBackTheHeldMessages(piece: PieceRow, held: TheHeldMessagesCarrying): boolean {
    const { session } = held
    if (session !== null) {
      for (const one of held.handedOn) this.whatWaitsForItsStart(piece.owner, one.id)
      const taken = [...held.inTheMailbox, ...held.handedOn]
      for (const one of taken) this.takeQueuedBack(session, one)
      return taken.length > 0
    }
    let took = false
    for (const id of held.waiting) {
      const waiting = this.whatWaitsForItsStart(piece.owner, id)
      if (waiting === undefined) continue
      this.host.writeIntoItsLedger(piece.owner, {
        type: 'message_unqueued',
        messageId: waiting.id,
        reason: 'cancelled',
        text: waiting.text,
        ...(waiting.attachments.length === 0 ? {} : { attachments: [...waiting.attachments] }),
        ...waiting.authorship,
      })
      took = true
    }
    return took
  }

  /**
   * ⚑ **D-017 · R3 — take one message out of what waits for a conversation's next start**: what a
   * stop handed on ({@link heldAtAStop}), else its still-open `message_queued` row, rebuilt
   * ({@link whatItsLedgerHoldsForItsStart}). ⚑ The entry, so its ending carries its own words, files
   * and authorship; `undefined` when nothing by that id waits — it went out, or it already has an
   * ending. ⛔ It writes nothing: the caller writes the ending it owes.
   */
  whatWaitsForItsStart(sessionId: string, messageId: string): QueuedMessage | undefined {
    const handedOn = this.heldAtAStop.get(sessionId)
    const held = handedOn?.find((one) => one.id === messageId)
    if (handedOn !== undefined && held !== undefined) {
      handedOn.splice(handedOn.indexOf(held), 1)
      // ⚑ Nothing left waiting: nothing to start it for.
      if (handedOn.length === 0) this.heldAtAStop.delete(sessionId)
      return held
    }
    return this.whatItsLedgerHoldsForItsStart(sessionId).find((one) => one.id === messageId)
  }

  /**
   * Every message a conversation's ledger still holds for its next start, rebuilt, read as its start
   * reads them: one its provider accepted while the receipt could not be written went out, though
   * its row is still open. After a relaunch the row is all that holds one. A ledger that cannot be
   * read holds none here (warned).
   */
  whatItsLedgerHoldsForItsStart(sessionId: string): QueuedMessage[] {
    const accepted = this.acceptedWithoutReceipt.get(sessionId)
    try {
      return this.deps.store
        .messagesWaitingIn(sessionId)
        .filter((row) => accepted?.has(row.messageId) !== true)
        .map((row) => this.host.rebuiltFromItsRow(row))
    } catch (error) {
      console.warn(
        `runtime host could not read what waits for ${sessionId}'s next start: ${errorMessage(error)}`,
      )
      return []
    }
  }

  /**
   * ⛔ **Take one held message out of a mailbox and write its ending** (429) — the body
   * {@link cancelQueuedMessage} and {@link takeBackTheHeldMessages} share.
   *
   * ⚠️ **Extracted rather than copied**, because a second spelling of *what it means to take a
   * message back* is a second thing to keep in step, and the ending row is what every reader of a
   * queued message rebuilds from. ⛔ **It asks no rails**: each caller owns its own refusals —
   * `cancelQueuedMessage` has four since `624` and this dispatch's verb has one — and a guard
   * folded in here would be a rule neither call site decided about. ⚑ **`624`'s is deliberately
   * NOT here**: a take-back and a close find a held message by {@link QueuedMessage.piece}, which
   * only a brief or a new brief carries, so a notice is unreachable from those doors by
   * construction.
   *
   * 🔴 **690 · and callers with an ending of their own** — this app taking back its own notice
   * (R32): since `703` {@link takeBackWhatALaterFactMadeFalse}. ⚑ The ending is the only thing that
   * differs, so it is a parameter here rather than a second spelling of the row every rebuild reads;
   * ⚠️ the two callers a person or an agent drives pass nothing, and write `cancelled` as they
   * always have.
   */
  takeQueuedBack(
    session: HostedSession,
    queued: QueuedMessage,
    why: HowItWasTakenBack = { reason: 'cancelled' },
  ): void {
    this.host.takeQueued(session, queued)
    this.host.publishOurs(session, {
      type: 'message_unqueued',
      messageId: queued.id,
      reason: why.reason,
      ...(why.reason === 'retracted' ? { detail: why.detail } : {}),
      text: queued.text,
      ...(queued.attachments.length > 0 ? { attachments: [...queued.attachments] } : {}),
      // ⚑ **406** — see {@link UnqueuedMessageEvent.work}. A window that paged past the queueing
      // rebuilds the row from THIS event, and a rebuild with no subject is drawn as the person's.
      // 🔴 **687 · and the AUTHORSHIP, whole** (R22) — see {@link UnqueuedMessageEvent.attribution}.
      // ⛔ `413` took `attribution` off here (*"nothing was sent, so there is no turn to author"*),
      // and a cancelled go-ahead — whose authorship IS `attribution` — rebuilt as the person's.
      ...queued.authorship,
    })
    // 🔴 **638 · a held message was CANCELLED**, which closes the piece a brief was carrying. ⛔
    // Placed in the shared helper rather than at its callers, so `cancelQueuedMessage`,
    // `takeBackPiece` and — since `690` — the app's own retraction cannot come to announce
    // differently. ⚠️ A retracted notice closes no piece; announcing it anyway costs one re-read.
    this.host.theWorldMoved('work')
    // ⚑ **D-036 · and so its giver may wait on something else**
    // ({@link itsGiversWaitMayHaveMoved}). ⚠️ No `work_*` row says so when a person cancels a held
    // brief: the fold ends the piece off this ending alone. ⚑ Only a brief or a new brief carries a
    // piece.
    if (queued.piece !== undefined) this.host.itsGiversWaitMayHaveMoved(queued.piece)
  }

  /**
   * Shows a row an awaited command has already committed. ⛔ The row stands whatever happens here,
   * so a failure to show it is warned and never read as a failed write.
   */
  showWhatIsDown(entry: RuntimeEventMessage, show: () => void): void {
    try {
      show()
    } catch (error) {
      console.warn(
        `runtime host wrote ${entry.event.type} into ${entry.sessionId}'s record and could not show it: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * {@link writeRecord} for a write that is one awaited named command: a failure is reported and
   * thrown by {@link writeRecord} itself, so both say it the same way.
   */
  async writeTheRecord<T>(sessionId: string, table: string, write: () => Promise<T>): Promise<T> {
    try {
      return await write()
    } catch (error) {
      return this.host.writeRecord(sessionId, table, () => {
        throw error
      })
    }
  }
}
