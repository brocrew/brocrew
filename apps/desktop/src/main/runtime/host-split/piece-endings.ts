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
import type { DeliveryAndWindow } from './delivery-and-window'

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
  deliverWhenItRuns: DeliveryAndWindow['deliverWhenItRuns']
  endThePiece(owner: string, row: WorkTakenBackEvent | WorkClosedEvent): void
  heldBy(conversation: string): readonly HeldPiece[]
  heldTaskLines(held: readonly HeldPiece[], limit: number): readonly string[]
  holdUntilItStarts(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind?: MailboxKind,
    kept?: (where: WhereHeldWordsWait, id?: string) => void,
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
  writeIntoItsLedger(sessionId: string, row: IntoItsLedger, landed?: () => void): void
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
    const itsTurn = queued ? null : this.theTurnOnThePieceItIsOn(piece, session)
    // A brief its provider took is delivered, though the receipt of it could not be written.
    const briefNeverDelivered =
      queued || (piece.briefHandedOver !== true && !this.itsBriefWasAccepted(piece))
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

  afterTheTakeBackIsDown(ready: TakeBackReady, show: () => void, itsGiverStays: boolean): boolean {
    const { piece, session } = ready
    show()
    const tookBackTheMessage = this.host.takeBackTheHeldMessages(piece, ready.held)
    // Retract the original giver's stale notices only for work a conversation gave.
    if (itsGiverStays && givenByAConversation(piece))
      this.host.takeBackWhatALaterFactMadeFalse(
        piece,
        aPersonTypedIt(ready.by) ? 'taken-back-by-person' : 'withdrawn',
      )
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
    // Take back held messages only after the work_closed write.
    this.host.takeBackTheHeldMessages(piece, stands.held)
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

  itsTurnIsThePieces(session: HostedSession, piece: PieceRow): boolean {
    const whose = session.itsTurnIs
    return !whose.aPersons && whose.names.every((one) => one === piece.piece)
  }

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
    session.handle.endEverythingTheTurnStarted?.()
    return true
  }

  itsNextPieceWaitsForTheStop(session: HostedSession, stop: Promise<void>): void {
    try {
      if (!this.host.itIsAService(session.id)) return
    } catch (error) {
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

  async tellItsOwnerItWasTakenBack(
    piece: PieceRow,
    endedBy: string | null,
    actor?: ActedBy,
    reason?: string,
  ): Promise<Told> {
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

  async tellItsOwnerOfItsInputs(
    piece: Pick<PieceRow, 'piece' | 'label' | 'owner'> & { readonly title: string | null },
    giver: string,
    inputs: readonly { readonly resource: string; readonly name: string }[],
  ): Promise<Told> {
    const text = `${this.host.whatToCallTheConversation(giver)} added files to ${pieceLine(piece.label, piece.title)}. ${resourcesSaid('Its new inputs', inputs)}`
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
      if (error instanceof AStartAfterItsWordsWereKept)
        return deliveryOf({ outcome: 'queued', messageId: error.messageId })
      console.warn(
        `runtime host could not tell ${piece.owner} of the new inputs of ${piece.label}: ${errorMessage(error)}`,
      )
      return notTold(error)
    }
  }

  async tellItsOwnerItsNewBrief(
    piece: PieceAConversationGave,
    brief: string,
    by: Caller,
    withItsGive: boolean,
  ): Promise<Told<NewBriefDelivery>> {
    try {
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

  async toItsHolderAlone(
    piece: Pick<PieceRow, 'owner' | 'label'>,
    text: string,
    by: Caller,
    says: AgentMessageKind | null,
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

  theHeldMessagesCarrying(piece: PieceRow, slot: SessionSlot | undefined): TheHeldMessagesCarrying {
    const carries = (one: { readonly piece?: string }): boolean => one.piece === piece.piece
    const session = slot?.session ?? null
    if (slot !== undefined && session !== null) {
      const inTheMailbox = session.mailbox.filter(carries)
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

  whatWaitsForItsStart(sessionId: string, messageId: string): QueuedMessage | undefined {
    const handedOn = this.heldAtAStop.get(sessionId)
    const held = handedOn?.find((one) => one.id === messageId)
    if (handedOn !== undefined && held !== undefined) {
      handedOn.splice(handedOn.indexOf(held), 1)
      if (handedOn.length === 0) this.heldAtAStop.delete(sessionId)
      return held
    }
    return this.whatItsLedgerHoldsForItsStart(sessionId).find((one) => one.id === messageId)
  }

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
      ...queued.authorship,
    })
    this.host.theWorldMoved('work')
    if (queued.piece !== undefined) this.host.itsGiversWaitMayHaveMoved(queued.piece)
  }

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
