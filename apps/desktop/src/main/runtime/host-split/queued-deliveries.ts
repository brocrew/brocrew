import { incompleteTurnBlock, type PreparedTurnBlock } from '../work-reads'
import type { RuntimeEventSink, Caller } from '../conversation-caller'
import { sessionSignInKey } from './sign-ins'
import {
  aRowADeliveryCanStart,
  type NewSessionRecord,
  type SessionStore,
} from '../../db/session-store'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type {
  MailboxKind,
  QueuedMessageEvent,
  UnqueuedMessageEvent,
} from '../../../shared/conversation-events'
import type { UserTurnEvent } from '../../../shared/human-answer-contracts'
import type { AskHandoffInput } from '../../../shared/ask-delivery-contracts'
import type {
  TurnFacts,
  ThePieceWrittenDown,
  OneMessageOfATurn,
  ThePieceATurnCarries,
} from '../message-records'
import type { AgentMessageKind } from '../../../shared/work-report-contracts'
import type { WorkGivenEvent, WorkSentEvent } from '../../../shared/task-events'
import {
  type QueueOutcome,
  TURN_ATTRIBUTION_KEYS,
  type ProviderHomesReprovision,
  type RuntimeEventMessage,
  type WordsKeptForItsStart,
} from '../../../shared/runtime-ipc'
import { recheckHandedPaths } from '../handed-path'
import { errorMessage } from '@brobot2/runtime/wire-values'
import {
  aReplacementGoesFirst,
  ItStoppedUnderTheDelivery,
  isRunnableHeldMessage,
  somethingRunnableIsHeld,
} from './deliveries'
import { ACommandTakesNoAttachments } from '../a-command-goes-as-typed'
import { RecordWriteFailed } from '../record-write'
import { TurnInProgress } from '@brobot2/runtime'
import { aServerNotReached, mayHaveArrived } from '@brobot2/runtime/remote'
import {
  newQueuedMessageId,
  rowOfHeldMessage,
  insertHeldMessage,
  type QueuedMessage,
} from '../queued-message'
import type { PressStamp } from '../../../shared/mailbox'
import {
  aPersonsOwn,
  grantOf,
  whoseWordsTheseAre,
  type WhatTheGateDecided,
  type WhatTheGateIsAsked,
} from './whose-words'
import type { HostedSession, ProviderHandover } from './hosted-session'
import type { ModelAndEffort } from '../../../shared/model-choice-contracts'
import type { ConversationTitledEvent } from '../../../shared/conversation-title'
import type { GivenFolder } from '../../../shared/work-folders'
import type { Provider } from '@brobot2/shared'
import type { TurnOrigin } from '../turn-origin'
import type { RequestState } from '../../../shared/question-contracts'
import type { SessionSlot } from './session-slot'
import type { BytesToKeep } from '../kept-files'
import type { HeldQueue } from './held-queue'
import type { SendNotices } from './send-notices'
import type { ServiceStarts } from './service-starts'
import type { LedgerAppends } from '../../database/index'
import type { RecordedAskAttempt } from './ask-handoffs'
import type { AskRecording } from './ask-recording'
import type { RegistrationAndLedger } from './registration-and-ledger'
import { theProviderLostIt } from './reopens'
import type { SendBlock } from './send-block'
import type { TurnHandover } from './turn-handover'
import type { WakeUpRuns } from './wake-up-runs'

type QueuedDeliveriesDeps = {
  readonly store: Pick<
    SessionStore,
    | 'append'
    | 'create'
    | 'defaultConversationTitle'
    | 'nextOrdinal'
    | 'piecesOwnedBy'
    | 'recordGive'
    | 'recordedOne'
    | 'titleConversation'
    | 'workById'
  >
}

/** What QueuedDeliveries reaches in RuntimeHost, each read only when called. */
interface QueuedDeliveriesHost {
  prepareTurnBlock(session: HostedSession, piece: string | null): Promise<PreparedTurnBlock>
  requireToMessage(sessionId: string, by: Caller, messageAct?: string): HostedSession
  sessionFor(sessionId: string, gate: (slot: SessionSlot) => void): HostedSession
  assertCanTakeTurn(
    session: HostedSession,
    verb: 'queue' | 'send',
    content: WhatTheGateIsAsked,
  ): Promise<WhatTheGateDecided>
  originOf(by: Caller): TurnOrigin | null
  itJoinsWhatWaits(session: HostedSession, text: string, from: TurnOrigin | null): boolean
  itStoppedUnder(session: HostedSession): boolean
  aReopenCarriesIt(error: unknown, by: Caller, session: HostedSession): boolean
  somethingIsOnItsWayTo(session: HostedSession): boolean
  theWorkOnItsWayTo(session: HostedSession, giveUpAt: number): Promise<void>
  howItsQuestionEnded(asker: string, requestId: string): Exclude<RequestState, 'open'> | null
  itTakesAMessageStraightIn: HeldQueue['itTakesAMessageStraightIn']
  itWaitsForItsLimit(session: HostedSession, aPersonsOwn: boolean): boolean
  theReceiverOf: ServiceStarts['theReceiverOf']
  workSetsOffTo(session: HostedSession): { arrived: () => void }
  sendAs(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    how: {
      readonly facts: TurnFacts
      readonly ifItLosesTheRace: 'pass-it-on'
      readonly says: AgentMessageKind | null
      readonly messageToHold: (
        authorship: QueuedMessage['authorship'],
        drives: string | null,
      ) => QueuedMessage
      readonly onAStop?: 'start-it-again'
    },
  ): Promise<WordsKeptForItsStart | void>
  noteTheSending: SendNotices['noteTheSending']
  preparedTurnCanGo(session: HostedSession, startedAt: number, endedAt: number): boolean
  assertAcceptsMessages(session: HostedSession, verb: 'queue' | 'send'): void
  thePieceTheseWordsDrive(recipient: string, facts: TurnFacts): string | null
  forgetTheMoveHandoff(session: HostedSession, by: Caller): void
  closeMoveOffersForReply(session: HostedSession, by: Caller): void
  publishOurs: SendBlock['publishOurs']
  publishStateIfChanged(session: HostedSession): void
  copyHomeWhenIdle(provider: Provider, key: string): Promise<void>
  reopenForWhatWaits(session: HostedSession): void
  paused(): boolean
  hasPendingAskRecording(session: HostedSession): boolean
  homeCopyInProgress(key: string): boolean
  compactBeforeTheNextInput(session: HostedSession): void
  reopenWhenItsToolsMoved(session: HostedSession): boolean
  closeIfMetAgain(session: HostedSession): void
  dropObsoleteReconciliationNotices(session: HostedSession): void
  letGoOfAContinuationNotForThisLife(session: HostedSession): void
  cutHoldsTheFirstBatch(sessionId: string): boolean
  aCallersWordsWaitForItsQueue: ServiceStarts['aCallersWordsWaitForItsQueue']
  stateMayHaveMoved(sessionId: string): void
  theReachOfHeldWords(
    sessionId: string,
    queued: QueuedMessage,
  ): ReturnType<ServiceStarts['theReachOfACallersWords']> | null
  originalAskPart(facts: Pick<TurnFacts, 'asks'>): Pick<UserTurnEvent, 'originalOpening'>
  theWordsAboutItsJobsWereSent(conversation: string): Promise<void>
  theContinuationWasSent(session: HostedSession, noticeId: string): void
  acceptedWithoutReceipt(): Map<string, Set<string>>
  askRecording(): Pick<
    AskRecording,
    'retryAskRecording' | 'beginAskHandoff' | 'settleUnacceptedAsk'
  >
  heldQueue(): Pick<
    HeldQueue,
    | 'theTurnItTakes'
    | 'startsATurn'
    | 'readyToGo'
    | 'holdsQueued'
    | 'aCallersWordsGoNow'
    | 'takeQueued'
    | 'abandonHeldMessage'
    | 'endItUnsent'
  >
  sendBlock(): Pick<SendBlock, 'theInputsOf' | 'setQueuedSendProgress' | 'settleQueuedSendFailure'>
  turnHandover(): Pick<
    TurnHandover,
    | 'beginMoveHandoff'
    | 'handToProvider'
    | 'handTogetherToProvider'
    | 'needsTurnBlock'
    | 'currentPieceFor'
  >
  appendTheseRows: LedgerAppends['appendTheseRows']
  recordCommand: RegistrationAndLedger['recordCommand']
  tellGiverOfItsUnstartedBrief: WakeUpRuns['tellGiverOfItsUnstartedBrief']
  takeLedgerOrdinal(session: HostedSession): number
  writeRecord<T>(sessionId: string, table: string, write: () => T): T
  keepAgain(files: readonly BytesToKeep[]): void
  showTheWindowsLookingAt(sessionId: string, message: RuntimeEventMessage): void
  emitOurs(session: HostedSession, message: RuntimeEventMessage): void
  rememberLedgerOrdinal(session: HostedSession, ordinal: number): void
  restoreArchiveForNewWork(owner: string): (() => void) | null
  theWorldMoved(what: 'work' | 'conversations' | 'persons'): void
  writeIntoItsLedger(sessionId: string, row: WorkSentEvent): void
  now(): number
  slots(): ReadonlyMap<string, SessionSlot>
  deliveryWaitMs(): number
  anEarlierPressIsUnsettled(conversation: string, pressed: PressStamp): boolean
  profileOf(): (conversation: string) => string | null
  homeCopies(): ReadonlyMap<
    Provider,
    ReadonlyMap<string, Pick<ProviderHomesReprovision['profiles'][number], 'state'>>
  >
}

/** Queue handover and the ledger records it writes when it delivers work. */
export class QueuedDeliveries {
  constructor(
    private readonly readDeps: () => QueuedDeliveriesDeps,
    private readonly host: QueuedDeliveriesHost,
  ) {}

  private get deps(): QueuedDeliveriesDeps {
    return this.readDeps()
  }

  flush(session: HostedSession): void {
    if (this.host.paused()) return
    if (
      this.host.hasPendingAskRecording(session) &&
      (session.flushing !== null || !this.host.askRecording().retryAskRecording(session, false))
    )
      return
    if (somethingRunnableIsHeld(session)) this.host.compactBeforeTheNextInput(session)
    if (session.explicitCompaction !== undefined) return
    if (session.compactionWhenIdle !== undefined && !aReplacementGoesFirst(session)) return
    const key = sessionSignInKey(session)
    const copy = this.host.homeCopies().get(session.provider)?.get(key)
    if (copy?.state === 'pending') {
      void this.host.copyHomeWhenIdle(session.provider, key)
      if (this.host.homeCopyInProgress(key)) return
    }
    // A reopen for the tools a person approved goes before anything held: what is held goes in as
    // the conversation starts again.
    if (
      (session.itsToolsMoved !== undefined || session.reopeningForItsTools === true) &&
      this.host.reopenWhenItsToolsMoved(session)
    ) {
      return
    }
    this.host.closeIfMetAgain(session)
    if (session.mailbox.length === 0 || session.flushing) return
    this.host.dropObsoleteReconciliationNotices(session)
    this.host.letGoOfAContinuationNotForThisLife(session)
    const refused = session.refusedUnsent
    const free = session.mailbox.filter((one) => !refused?.has(one.id))
    if (!this.host.heldQueue().startsATurn(session.id, free)) return
    if (this.host.cutHoldsTheFirstBatch(session.id) && !session.mailbox.some(aPersonsOwn)) return
    const atItsLimit = this.host.itWaitsForItsLimit(session, false)
    // The host is deliberately putting a turn on this session right now, so the queue waits its
    // place in the order the user asked for.
    if (session.holdingQueue) return
    if (session.handle.status() !== 'idle') return
    const itsQueueIsUnread = this.host.aCallersWordsWaitForItsQueue(session)
    if (atItsLimit && !session.mailbox.some(aPersonsOwn)) {
      this.host.reopenForWhatWaits(session)
      return
    }
    session.flushing = this.runFlush(session, atItsLimit || itsQueueIsUnread).then(
      (endedWhatItTookWithoutATurn) => {
        session.flushing = null
        this.host.stateMayHaveMoved(session.id)
        if (endedWhatItTookWithoutATurn) this.flush(session)
        else {
          // A compaction asked for while this prepared its turn goes first, and nothing else starts it.
          this.host.compactBeforeTheNextInput(session)
          this.host.reopenForWhatWaits(session)
        }
      },
      (error: unknown) => {
        session.flushing = null
        this.host.stateMayHaveMoved(session.id)
        throw error
      },
    )
  }

  private async runFlush(session: HostedSession, onlyAPersons = false): Promise<boolean> {
    const heldQueue = this.host.heldQueue()
    const askRecording = this.host.askRecording()
    const sendBlock = this.host.sendBlock()
    const turnHandover = this.host.turnHandover()
    const took = heldQueue.theTurnItTakes(session, onlyAPersons)
    if (took.length === 0) return false
    const checked = await Promise.all(took.map((queued) => heldQueue.readyToGo(session, queued)))
    let going = took.flatMap((queued, at) => {
      const handed = checked[at] ?? null
      return handed !== null && heldQueue.holdsQueued(session, queued) ? [{ queued, handed }] : []
    })
    if (going.length === 0) return true
    let sending: readonly OneMessageOfATurn[] = []
    let usageRefusableInput: readonly QueuedMessage[] | undefined
    const personalWorkTurnBefore = session.personalWorkTurn
    let personalHandover: number | undefined
    let moveHandoff: object | undefined
    let askAttempt: RecordedAskAttempt | undefined
    let handover: ProviderHandover | undefined
    try {
      const [only] = going
      await this.host.assertCanTakeTurn(session, 'send', {
        text: going.map(({ queued }) => queued.text).join('\n\n'),
        attached: going.reduce((all, { handed }) => all + handed.paths.length, 0),
        from: going.length === 1 && only !== undefined ? (only.queued.origin ?? null) : null,
      })
      const startedAt = session.personalHandover
      const endedAt = session.turnsEnded
      const preparedPiece = turnHandover.currentPieceFor(
        going.map(({ queued }) => ({
          queued,
          handing:
            queued.piece === undefined || queued.label === undefined
              ? null
              : { piece: queued.piece },
        })),
      )
      const prepare =
        going.length !== 1 ||
        only === undefined ||
        turnHandover.needsTurnBlock(session, only.queued.text, only.queued.origin ?? null)
      const prepared = prepare
        ? await this.host.prepareTurnBlock(session, preparedPiece)
        : undefined
      if (!this.host.preparedTurnCanGo(session, startedAt, endedAt)) return true
      if (
        this.host.paused() ||
        session.explicitCompaction !== undefined ||
        (session.compactionWhenIdle !== undefined && !aReplacementGoesFirst(session))
      )
        return false
      this.host.dropObsoleteReconciliationNotices(session)
      this.host.letGoOfAContinuationNotForThisLife(session)
      going = going.filter(({ queued }) => heldQueue.holdsQueued(session, queued))
      if (going.length === 0) return true
      const someWait = going.some(
        ({ queued }) => this.host.theReachOfHeldWords(session.id, queued) === 'unknown',
      )
      going = going.filter(
        ({ queued }) =>
          heldQueue.aCallersWordsGoNow(session, queued) && (!someWait || aPersonsOwn(queued)),
      )
      if (going.length === 0) return true
      if (
        session.compactionWhenIdle !== undefined &&
        (!aReplacementGoesFirst(session) || going[0]?.queued !== session.mailbox[0])
      )
        return false
      const pieces = going.some(({ queued }) => queued.piece !== undefined)
        ? this.deps.store.piecesOwnedBy(session.id)
        : []
      sending = going.map(({ queued, handed }) => {
        const now =
          queued.piece === undefined ? undefined : pieces.find((one) => one.piece === queued.piece)
        let words = queued.text
        if (now !== undefined && queued.rebrief !== true) words = now.brief
        const handing: ThePieceATurnCarries | null =
          queued.piece === undefined || queued.label === undefined
            ? null
            : {
                piece: queued.piece,
                label: queued.label,
                title: now?.title ?? this.deps.store.workById(queued.piece)?.title ?? null,
                definitionOfDone: now?.definitionOfDone ?? undefined,
                as: queued.rebrief === true ? 'rebriefed' : 'given',
                inputs: sendBlock.theInputsOf(queued.piece),
                ...grantOf(now?.givenFolder),
              }
        return { queued, words, handed, handing }
      })
      const currentPiece = turnHandover.currentPieceFor(sending)
      if (currentPiece !== preparedPiece) return true
      // The footer is an input snapshot taken before the durable move operation. Its existing
      // write -> send sequence must not gain a worker wait or a second queue ending.
      const turnBlock = prepared?.atUse()
      session.handingOver = sending.map(({ queued }) => queued)
      try {
        for (const { queued, handed } of sending) {
          if (queued.authorship.movedFrom === undefined) continue
          const { authorship } = queued
          const event: UnqueuedMessageEvent = {
            type: 'message_unqueued',
            messageId: queued.id,
            reason: 'handover',
            text: queued.text,
            ...authorship,
            ...(handed.paths.length === 0 ? {} : { attachments: handed.paths }),
          }
          // The ordinary recorder may keep a live session after a write fails; a move must not send,
          // so it waits for its row before the handover, and a failed one is said, then throws
          // before it.
          const at = this.host.now()
          await this.host.recordCommand(
            session,
            async () => {
              await this.host.appendTheseRows(
                [{ sessionId: session.id, event, at, ordinal: { atLeast: session.ordinal } }],
                ([ordinal]) => {
                  session.ordinal = Math.max(session.ordinal, ordinal! + 1)
                  this.host.emitOurs(session, {
                    sessionId: session.id,
                    ordinal: ordinal!,
                    at,
                    event,
                  })
                },
              )
            },
            'events',
            'The moved request couldn’t be saved. It’s still held here. Send a message and it follows.',
          )
          queued.moveHandoverStarted = true
        }
        const [one] = sending
        personalHandover = session.personalHandover + 1
        moveHandoff = turnHandover.beginMoveHandoff(
          session,
          sending.length === 1 &&
            one !== undefined &&
            TURN_ATTRIBUTION_KEYS.every(
              (key) => key === 'movedFrom' || one.queued.authorship[key] === undefined,
            ),
        )
        const originals = sending.flatMap(({ queued }, inputIndex): AskHandoffInput[] =>
          queued.asks?.originalOpening === undefined
            ? []
            : [{ opening: queued.asks.originalOpening, inputIndex, heldMessageId: queued.id }],
        )
        if (originals.length > 0) askAttempt = askRecording.beginAskHandoff(session, originals)
        usageRefusableInput = sending.map(({ queued }) => queued)
        sendBlock.setQueuedSendProgress(session, usageRefusableInput, true)
        session.usageRefusableInput = usageRefusableInput
        handover =
          sending.length === 1 && one !== undefined
            ? turnHandover.handToProvider(
                session,
                one.words,
                one.handed.paths,
                one.handing,
                one.queued.drives ?? null,
                one.queued.about ?? null,
                one.queued.origin ?? null,
                one.queued.authorship,
                one.queued.interrupting,
                undefined,
                turnBlock,
              )
            : turnHandover.handTogetherToProvider(
                session,
                sending,
                turnBlock ?? incompleteTurnBlock(),
              )
        await handover.accepted
      } finally {
        session.handingOver = []
      }
    } catch (error) {
      if (session.usageRefusableInput === usageRefusableInput) delete session.usageRefusableInput
      askRecording.settleUnacceptedAsk(session, askAttempt, error)
      if (error instanceof TurnInProgress && session.personalHandover === personalHandover)
        session.personalWorkTurn = personalWorkTurnBefore
      if (session.moveRequestHandoff === moveHandoff) session.moveRequestRowPending = false
      // An opaque handoff may have reached the provider. A move never retries that attempt.
      for (const { queued } of sending) {
        if (queued.moveHandoverStarted) heldQueue.takeQueued(session, queued)
      }
      const still = going.filter(({ queued }) => heldQueue.holdsQueued(session, queued))
      const [command] = still
      if (error instanceof ACommandTakesNoAttachments && command !== undefined) {
        sendBlock.setQueuedSendProgress(
          session,
          still.map(({ queued }) => queued),
          false,
        )
        heldQueue.abandonHeldMessage(session, command.queued, error.message)
        return true
      }
      sendBlock.settleQueuedSendFailure(
        session,
        still.map(({ queued }) => queued),
        error,
      )
      if (!(error instanceof TurnInProgress)) {
        const cut = still.find(({ queued }) => queued.authorship.appNotice === 'a-turn-the-app-cut')
        if (cut !== undefined && cut.queued.continuationSendFailed !== true) {
          cut.queued.continuationSendFailed = true
          this.host.theWorldMoved('persons')
        }
      }
      if (!(error instanceof TurnInProgress) && !session.itsSignInMovedOn) {
        const failure = theProviderLostIt(error) ? 'missing-session' : 'handoff-unconfirmed'
        // The end of the refused turn can arrive after the refusal and free the queue again. A
        // server out of reach refused nothing, and its words go once it is back.
        const isRefused = handover !== undefined && aServerNotReached(error) === null
        const why = isRefused ? errorMessage(error) : undefined
        for (const { queued } of sending) {
          if (!heldQueue.holdsQueued(session, queued)) continue
          // A new brief drives nothing itself: it still goes with the next words that do.
          if (isRefused && isRunnableHeldMessage(queued)) {
            ;(session.refusedUnsent ??= new Set()).add(queued.id)
            delete queued.alone
          }
          this.host.tellGiverOfItsUnstartedBrief(session.id, queued, queued.id, failure, why)
          // What arrived would be done twice if it went again once the server is back. Its giver is
          // told, and a person reads it on the row; no other sender would hear that it ended. A
          // person's reason for cancelling a schedule is read on the row too.
          const itsSenderHears =
            aPersonsOwn(queued) ||
            queued.authorship.appNotice === 'a-schedule-cancelled-with-a-reason' ||
            (queued.piece !== undefined && queued.rebrief !== true)
          if (mayHaveArrived(error) && itsSenderHears)
            heldQueue.endItUnsent(session, queued, { reason: 'handover' })
        }
      }
      return false
    }
    const went = sending.filter(({ queued }) => heldQueue.holdsQueued(session, queued))
    const [alone] = went
    if (alone === undefined) {
      console.warn(
        `runtime session ${session.id}: what a turn took from the queue was handed over as the conversation ended — ` +
          'each message is recorded as abandoned, which is the ending the reader gets',
      )
      return false
    }
    const endings = new Map(
      went.flatMap(({ queued }): [string, UnqueuedMessageEvent][] =>
        queued.moveHandoverStarted
          ? []
          : [
              [
                queued.id,
                {
                  type: 'message_unqueued',
                  messageId: queued.id,
                  reason: 'sent',
                  text: queued.text,
                },
              ],
            ],
      ),
    )
    const finish = (committedEndings?: readonly RuntimeEventMessage[] | null): void => {
      if (askAttempt !== undefined) session.handingOver = []
      // The mailbox is updated before each disclosure, so a sent item can no longer be cancelled.
      for (const { queued } of went) {
        heldQueue.takeQueued(session, queued)
        const ending = endings.get(queued.id)
        if (committedEndings === undefined && ending !== undefined)
          this.host.publishOurs(session, ending)
      }
      if (committedEndings === null) return
      if (committedEndings !== undefined)
        for (const ending of committedEndings) this.host.emitOurs(session, ending)
      if (
        went.some(
          ({ queued }) => queued.authorship.appNotice === 'a-scheduled-job-that-will-not-run',
        )
      ) {
        void this.host.theWordsAboutItsJobsWereSent(session.id)
      }
      for (const { queued } of went) {
        if (queued.authorship.appNotice === 'a-turn-the-app-cut') {
          this.host.theContinuationWasSent(session, queued.id)
        }
      }
      this.host.theWorldMoved('work')
      this.host.publishStateIfChanged(session)
    }
    const askReceipt =
      askAttempt === undefined
        ? undefined
        : {
            attempt: askAttempt,
            endings: [...endings.values()],
            afterCommit: finish,
            releaseUnrecorded: () => {
              const acceptedWithoutReceipt = this.host.acceptedWithoutReceipt()
              const accepted = acceptedWithoutReceipt.get(session.id) ?? new Set<string>()
              for (const { queued } of went) accepted.add(queued.id)
              acceptedWithoutReceipt.set(session.id, accepted)
              finish(null)
            },
            noteInputRecorded: () => handover.noteInputRecorded?.(),
          }
    const withTurn =
      askReceipt === undefined && went.some(({ queued }) => queued.sendInProgress === true)
        ? [...endings.values()]
        : undefined
    if (askReceipt === undefined) finish(withTurn === undefined ? undefined : null)
    else session.handingOver = went.map(({ queued }) => queued)
    const publishTurn = (turn: UserTurnEvent): false => {
      try {
        this.host.publishOurs(
          session,
          turn,
          undefined,
          moveHandoff,
          personalHandover,
          askReceipt,
          withTurn,
        )
      } catch (error) {
        if (withTurn === undefined || !(error instanceof RecordWriteFailed)) throw error
        this.host.publishStateIfChanged(session)
        return false
      }
      if (withTurn !== undefined) finish([])
      if (askReceipt === undefined) handover.noteInputRecorded?.()
      return false
    }
    const askedForTheStop = went.some((one) => one.queued.interrupting !== undefined)
    if (went.length > 1) {
      return publishTurn({
        type: 'user_turn',
        ...(askAttempt === undefined ? {} : { askHandoffAttempt: askAttempt.reference }),
        humanInitiated: went.some((one) => one.queued.authorship.humanInitiated === true),
        text: went.map(({ words }) => words).join('\n\n'),
        parts: went.map((one) => ({
          text: one.words,
          ...(one.handed.paths.length > 0 ? { attachments: one.handed.paths } : {}),
          ...one.queued.authorship,
          ...this.host.originalAskPart(one.queued),
          ...(one.queued.piece === undefined || one.queued.label === undefined
            ? {}
            : { piece: one.queued.piece, label: one.queued.label }),
          ...(one.queued.drives === undefined ? {} : { drives: one.queued.drives }),
        })),
        ...(askedForTheStop ? { askedForTheStop } : {}),
      })
    }
    const { queued, words, handed } = alone
    return publishTurn({
      type: 'user_turn',
      ...(askAttempt === undefined ? {} : { askHandoffAttempt: askAttempt.reference }),
      text: words,
      ...(handed.paths.length > 0 ? { attachments: handed.paths } : {}),
      ...queued.authorship,
      ...this.host.originalAskPart(queued),
      ...(queued.piece === undefined || queued.label === undefined
        ? {}
        : { piece: queued.piece, label: queued.label }),
      ...(queued.drives === undefined ? {} : { drives: queued.drives }),
      ...(askedForTheStop ? { askedForTheStop } : {}),
    })
  }

  aPersonsWindowMayTakeIt(sessionId: string, window: RuntimeEventSink): boolean {
    if (!window.aPersonIsBehindIt) return false
    const slot = this.host.slots().get(sessionId)
    if (slot === undefined || slot.ownerId !== null) return false
    if (!slot.aDeliveryStartedItWithNoWindow) return false
    if (slot.spawnedBy !== null || slot.commandedBy !== null) return false
    const row = this.deps.store.recordedOne(sessionId)
    return row !== null && aRowADeliveryCanStart(row)
  }

  async queueAs(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: TurnFacts,
    says: AgentMessageKind | null,
    mode: 'as-it-finds-it' | 'after-a-lost-race' | 'with-what-waits',
    onAStop?: (to: string) => Promise<QueueOutcome>,
    /** A person's Queue press: where it stands in the held order, kept through a lost race. */
    pressed?: PressStamp,
  ): Promise<QueueOutcome> {
    // Messages share the reach check with sendAs. Give already resolved its recipient.
    const session =
      facts.giving === undefined
        ? this.host.requireToMessage(sessionId, by, facts.messageAct)
        : this.host.sessionFor(sessionId, () => {})
    let itsSignInMovedOn = false
    try {
      await this.host.assertCanTakeTurn(session, 'queue', {
        text,
        attached: attachments.length,
        from: this.host.originOf(by),
      })
    } catch (error) {
      if (onAStop !== undefined && this.host.itStoppedUnder(session)) return onAStop(sessionId)
      if (!this.host.aReopenCarriesIt(error, by, session)) throw error
      itsSignInMovedOn = true
    }
    const from = this.host.originOf(by)
    const handed = await recheckHandedPaths(attachments, session.cwd)
    if ('refusal' in handed) throw new Error(handed.refusal)
    const giveUpAt = Date.now() + this.host.deliveryWaitMs()
    while (this.host.somethingIsOnItsWayTo(session) && Date.now() < giveUpAt) {
      await this.host.theWorkOnItsWayTo(session, giveUpAt)
    }
    let itsQuestionIsOver = false
    if (facts.asks !== undefined) {
      try {
        itsQuestionIsOver =
          this.host.howItsQuestionEnded(facts.asks.asker, facts.asks.requestId) !== null
      } catch (error) {
        console.warn(
          `runtime host could not ask whether ${facts.asks.requestId} still waits: ${errorMessage(error)}`,
        )
      }
    }
    let idle = false
    if (!itsSignInMovedOn && !itsQuestionIsOver) {
      // Card 743 · a press behind an earlier press still in its checks is held, never sent first.
      const straightIn =
        this.host.itTakesAMessageStraightIn(session, mode) &&
        (pressed === undefined || !this.host.anEarlierPressIsUnsettled(sessionId, pressed))
      // A held message needs the current limit fact before its first publication too.
      idle = !this.host.itWaitsForItsLimit(session, from?.who === 'a-person') && straightIn
    }
    const giving = facts.giving ?? null
    const carried = facts.giving ?? facts.rebriefing ?? null
    const theRebriefMark = facts.rebriefing === undefined ? {} : { rebrief: true as const }
    const toProfile =
      from?.who === 'a-caller-with-an-id' && says !== null
        ? this.host.profileOf()(session.id)
        : null
    const receiver =
      from?.who === 'a-caller-with-an-id' && says !== null
        ? this.host.theReceiverOf(session.id, facts)
        : {}
    const messageToHold = (
      authorship: QueuedMessage['authorship'],
      drives: string | null,
    ): QueuedMessage => {
      const about =
        from?.who === 'a-caller-with-an-id' ||
        facts.appNotice === 'a-work-wait-needs-attention' ||
        facts.appNotice === 'inputs-added-to-a-piece'
          ? (facts.aboutPiece?.piece ?? null)
          : null
      return {
        id: newQueuedMessageId(),
        kind,
        text,
        since: this.host.now(),
        attachments: handed.paths,
        authorship,
        ...(carried === null
          ? {}
          : { piece: carried.piece, label: carried.label, ...theRebriefMark }),
        ...(drives === null ? {} : { drives }),
        ...(from === null ? {} : { origin: from }),
        ...(facts.asks === undefined ? {} : { asks: facts.asks }),
        ...(facts.messageAct === undefined ? {} : { messageAct: facts.messageAct }),
        ...(about === null ? {} : { about }),
        ...(pressed === undefined ? {} : { pressed }),
      }
    }
    if (idle) {
      const onItsWay = giving === null ? null : this.host.workSetsOffTo(session)
      try {
        await this.host.sendAs(sessionId, text, by, attachments, {
          facts,
          ifItLosesTheRace: 'pass-it-on',
          says,
          messageToHold,
          ...(onAStop === undefined ? {} : { onAStop: 'start-it-again' as const }),
        })
      } catch (error) {
        if (error instanceof ItStoppedUnderTheDelivery && onAStop !== undefined) {
          onItsWay?.arrived()
          return onAStop(sessionId)
        }
        if (giving !== null && mayHaveArrived(error)) {
          // An agent there may be at it already: the piece stands, and its brief is not sent again.
          const sent = messageToHold(
            whoseWordsTheseAre(by, this.host.profileOf(), facts, says ?? undefined),
            this.host.thePieceTheseWordsDrive(session.id, facts),
          )
          this.recordTheGive(session, giving, sent.id, null, { queued: rowOfHeldMessage(sent) })
          this.host.tellGiverOfItsUnstartedBrief(session.id, sent, sent.id, 'handoff-unconfirmed')
          this.host.heldQueue().endItUnsent(session, sent, { reason: 'handover' })
          return { outcome: 'queued', messageId: sent.id }
        }
        if (!(error instanceof TurnInProgress) && !this.host.aReopenCarriesIt(error, by, session)) {
          throw error
        }
        onItsWay?.arrived()
        return this.queueAs(
          sessionId,
          text,
          by,
          attachments,
          kind,
          facts,
          says,
          'after-a-lost-race',
          onAStop,
          pressed,
        )
      } finally {
        onItsWay?.arrived()
      }
      if (giving !== null) this.recordTheGive(session, giving, null)
      if (says !== null) {
        this.host.noteTheSending(
          from,
          session,
          says,
          facts.aboutPiece ?? null,
          null,
          toProfile,
          text,
          receiver,
        )?.('sent')
      }
      return { outcome: 'sent' }
    }
    if (onAStop !== undefined && this.host.itStoppedUnder(session)) return onAStop(sessionId)
    this.host.assertAcceptsMessages(session, 'queue')
    const held = messageToHold(
      whoseWordsTheseAre(by, this.host.profileOf(), facts, says ?? undefined),
      this.host.thePieceTheseWordsDrive(session.id, facts),
    )
    const { id } = held
    const queued = rowOfHeldMessage(held)
    if (giving !== null) {
      this.recordTheGive(session, giving, id, null, { queued, mailboxEntry: held })
    } else {
      const aPlainReply = TURN_ATTRIBUTION_KEYS.every((key) => held.authorship[key] === undefined)
      if (aPlainReply) this.host.forgetTheMoveHandoff(session, by)
      this.host.publishOurs(session, queued)
      if (aPlainReply) this.host.closeMoveOffersForReply(session, by)
      if (mode === 'with-what-waits' && !this.host.itJoinsWhatWaits(session, text, from)) {
        held.alone = true
        const behind = session.mailbox.findIndex((one) => one.alone !== true)
        session.mailbox.splice(behind < 0 ? session.mailbox.length : behind, 0, held)
      } else insertHeldMessage(session.mailbox, held)
    }
    if (says !== null) {
      this.host.noteTheSending(
        from,
        session,
        says,
        facts.aboutPiece ?? null,
        id,
        toProfile,
        text,
        receiver,
      )?.('queued')
    }
    this.host.publishStateIfChanged(session)
    const copy = this.host.homeCopies().get(session.provider)?.get(sessionSignInKey(session))
    if (itsSignInMovedOn && copy?.state === 'pending')
      void this.host.copyHomeWhenIdle(session.provider, sessionSignInKey(session))
    else if (itsSignInMovedOn) this.host.reopenForWhatWaits(session)
    else this.flush(session)
    return { outcome: 'queued', messageId: id }
  }

  recordTheGive(
    target: HostedSession | string,
    piece: ThePieceWrittenDown,
    messageId: string | null,
    /** The model and effort a give to a service asked for, kept for its turn. */
    pairAsked: ModelAndEffort | null = null,
    opening?: {
      readonly conversation?: NewSessionRecord
      readonly queued?: QueuedMessageEvent
      readonly mailboxEntry?: QueuedMessage
      readonly recordAlongside?: { readonly table: string; readonly write: () => void }
    },
  ): void {
    const session = typeof target === 'string' ? null : target
    const owner = typeof target === 'string' ? target : target.id
    const at = this.host.now()
    // A give that starts a conversation writes its title in the same record as its first task, so
    // neither stands without the other.
    const titled: ConversationTitledEvent | null =
      piece.conversationTitle === undefined || piece.giver === null
        ? null
        : {
            type: 'titled',
            title: piece.conversationTitle,
            author: { kind: 'agent', conversation: piece.giver },
          }
    // A conversation nobody named is called by its first task's title. A title announces itself.
    const names = titled === null && this.deps.store.defaultConversationTitle(owner) === null
    let next = session === null ? this.deps.store.nextOrdinal(owner) : 0
    const nextOrdinal = (): number =>
      session === null ? next++ : this.host.takeLedgerOrdinal(session)
    const titledAt = titled === null ? null : nextOrdinal()
    const queued = opening?.queued
    const queuedAt = queued === undefined ? null : nextOrdinal()
    const ordinal = nextOrdinal()
    const event: WorkGivenEvent = {
      type: 'work_given',
      piece: piece.piece,
      label: piece.label,
      parent: piece.parent,
      givenBy: piece.giver,
      title: piece.title,
      brief: piece.brief,
      definitionOfDone: piece.definitionOfDone,
      // Leave messageId absent rather than null: derivePieces reads its absence.
      ...(messageId === null ? {} : { messageId }),
      ...(piece.givenFolder === null ? {} : { givenFolder: piece.givenFolder }),
      ...(pairAsked === null ? {} : { asked: pairAsked }),
    }
    const giver = piece.giver
    const giverSession = giver === null ? null : (this.host.slots().get(giver)?.session ?? null)
    const { receipt, publishArchiveRestoration } = this.host.writeRecord(
      owner,
      opening?.recordAlongside === undefined
        ? 'work,work_resource,events,archived_conversation'
        : `work,events,${opening.recordAlongside.table}`,
      () => {
        this.host.keepAgain(piece.inputBytes)
        if (opening?.conversation !== undefined) this.deps.store.create(opening.conversation)
        if (titled !== null && titledAt !== null) {
          this.deps.store.titleConversation(owner, titledAt, titled, at)
        }
        if (queued !== undefined && queuedAt !== null) {
          this.deps.store.append(owner, queuedAt, queued, at)
        }
        this.deps.store.recordGive(
          {
            piece: piece.piece,
            parent: piece.parent,
            number: piece.number,
            owner,
            givenBy: piece.giver,
            title: piece.title,
            brief: piece.brief,
            folder: piece.folder,
            inputs: piece.inputs,
          },
          ordinal,
          event,
          at,
        )
        opening?.recordAlongside?.write()
        if (giver === null) return { receipt: null, publishArchiveRestoration: null }
        const sent = workSent({ ...piece, as: 'given', to: owner })
        const giverOrdinal = Math.max(
          giverSession?.ordinal ?? 0,
          this.deps.store.nextOrdinal(giver),
        )
        this.deps.store.append(giver, giverOrdinal, sent, at)
        return {
          receipt: { sessionId: giver, ordinal: giverOrdinal, event: sent, at },
          publishArchiveRestoration: this.host.restoreArchiveForNewWork(owner),
        }
      },
    )
    const publish = (
      ord: number,
      event: WorkGivenEvent | ConversationTitledEvent | QueuedMessageEvent,
    ): void => {
      const row = { sessionId: owner, ordinal: ord, at, event }
      if (session === null) this.host.showTheWindowsLookingAt(owner, row)
      else this.host.emitOurs(session, row)
    }
    if (session !== null) {
      this.host.rememberLedgerOrdinal(session, ordinal)
      if (opening?.mailboxEntry !== undefined) session.mailbox.push(opening.mailboxEntry)
    }
    if (receipt !== null && giverSession !== null) {
      giverSession.ordinal = receipt.ordinal + 1
      this.host.rememberLedgerOrdinal(giverSession, receipt.ordinal)
    }
    if (titled !== null && titledAt !== null) {
      publish(titledAt, titled)
    }
    if (queued !== undefined && queuedAt !== null) publish(queuedAt, queued)
    publish(ordinal, event)
    if (receipt !== null) {
      if (giverSession === null) this.host.showTheWindowsLookingAt(receipt.sessionId, receipt)
      else this.host.emitOurs(giverSession, receipt)
    }
    publishArchiveRestoration?.()
    // Publish the change only after the work is written.
    this.host.theWorldMoved('work')
    if (names) this.host.theWorldMoved('conversations')
  }

  /** Write the receipt for a new brief into its giver's ledger. */
  noteWhatItGave(giver: string, sent: WorkSentFacts): void {
    this.host.writeIntoItsLedger(giver, workSent(sent))
  }
}

type WorkSentFacts = Omit<WorkSentEvent, 'type' | 'givenFolder'> & {
  readonly givenFolder?: GivenFolder | null
}

function workSent(sent: WorkSentFacts): WorkSentEvent {
  return {
    type: 'work_sent',
    piece: sent.piece,
    label: sent.label,
    as: sent.as,
    to: sent.to,
    title: sent.title,
    brief: sent.brief,
    ...(sent.givenFolder == null ? {} : { givenFolder: sent.givenFolder }),
  }
}
