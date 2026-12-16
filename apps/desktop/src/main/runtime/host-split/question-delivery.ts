import { type AskLedgerReference } from '../../../shared/ask-delivery-contracts'
import { RecordWriteFailed } from '../record-write'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { LedgerWrites } from './ledger-writes'
import { SendBlock } from './send-block'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { FactsAQueueCarries } from '../message-records'
import { KeptFiles } from '../kept-files'
import { ReplyDelivery } from './reply-delivery'
import { describeConversation } from '../../../shared/conversation-address'
import { outboundQuestionText } from '../outbound-question-words'
import { questionPromptForModel } from '../send-overflow'
import type { SendReceipt, SendRecipientState } from '../../../shared/tool-outcome'
import type { ItsLedger, QuestionLedger, StateLedger } from '../work-records'
import {
  THE_APP_ITSELF,
  sessionSpeakingAs,
  type RuntimeEventSink,
  type Caller,
} from '../conversation-caller'
import type { RuntimeEvent } from '@brobot2/runtime'
import { askedOfTheChannel, type UserInputQuestion } from '@brobot2/runtime'
import { type Provider } from '@brobot2/shared'
import type { RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import { type WorkThatNamesIt } from '../../../shared/piece-called'
import { type OfferedFile, type ResourceRefusal } from '../../resources/resources'
import { type RuntimeEventMessage, type QueueOutcome } from '../../../shared/runtime-ipc'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { QueuedMessageEvent, MailboxKind } from '../../../shared/conversation-events'
import type { ResourceRow } from '../../db/session-store'
import type { RowsUnread } from '../../../shared/rows-unread'
import { type ReplyRefusal } from '../reply-rails'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import type { PieceAConversationGave, TaskOutcome } from '../../../shared/task-contracts'
import { REQUEST_IS_OPEN } from '../../../shared/questions'
import type { RequestState, RoutedRequest } from '../../../shared/question-contracts'
import {
  questionKey,
  questionText,
  quotingTheQuestion,
  refuseQuestion,
  type AnAnswerOnItsWay,
  type AnAnswersOrigin,
  type WithdrawQuestionOutcome,
} from '../question-rails'
import type { QueuedMessage } from '../queued-message'
import {
  type OwedBy,
  type IntoItsLedger,
  type WhereAReplyWent,
  type WhereHeldWordsWait,
} from './deliveries'
import { type WordsForTheNextStart, type HostedSession } from './hosted-session'
import { type SessionSlot } from './session-slot'
import type { AcceptedAskReceipt } from './ask-handoffs'
import type { AskRecording } from './ask-recording'
import type { ServiceStarts } from './service-starts'

type QuestionDeliveryDeps = Pick<RuntimeHostDeps, 'store'>

/** What QuestionDelivery reaches in RuntimeHost, each read only when called. */
interface QuestionDeliveryHost {
  afterWhatArrivedFirst<T>(sessionId: string, deliver: () => Promise<T>): Promise<T>
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  howItsQuestionEnded(asker: string, requestId: string): Exclude<RequestState, 'open'> | null
  keptStopped(sessionId: string): boolean
  keptUntilItStarts: ServiceStarts['keptUntilItStarts']
  limitAccountOf(conversation: string, at: number): string | null
  oneLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => ItsLedger
  oneOwedReadPerAnswer(ledgerOf: (id: string) => StateLedger): OwedBy
  onePieceAsItStandsNow(piece: string): WorkThatNamesIt | null
  publishOurs(
    session: HostedSession,
    event: Parameters<SendBlock['publishOurs']>[1],
    at?: number,
    moveHandoff?: object,
    personalHandover?: number,
    askReceipt?: AcceptedAskReceipt,
  ): void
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
  recordOurs: AskRecording['recordOurs']
  sendFailedAfterRecording(error: unknown): Extract<SendRecipientState, { kind: 'cannot-run' }>
  stateOfARecordedMessage(owner: string, id: string): SendRecipientState
  takesADeliveryNow(sessionId: string): boolean
  theIdsItStandsFor(sessionId: string): readonly string[]
  theOneInItsPlace(sessionId: string): string
  theResetItWaitsFor(provider: Provider, account?: string | null): number | null
  theServiceOf(
    conversation: string,
    rootlessReading?: () => boolean | undefined,
  ): string | 'unknown' | null
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  whatToCallTheConversation(conversation: string): string
  answersOnTheirWay(): Set<string>
  keptFiles(): KeptFiles
  ledgerWrites(): LedgerWrites
  now(): () => number
  replyDelivery(): ReplyDelivery
  slots(): Map<string, SessionSlot>
}

/** Delivering a question to the one asked, reminding them, and telling the asker when it goes unanswered or the one asked is archived. */
export class QuestionDelivery {
  constructor(
    private readonly readDeps: () => QuestionDeliveryDeps,
    private readonly host: QuestionDeliveryHost,
  ) {}

  private get deps(): QuestionDeliveryDeps {
    return this.readDeps()
  }

  private get answersOnTheirWay(): Set<string> {
    return this.host.answersOnTheirWay()
  }

  private get keptFiles(): KeptFiles {
    return this.host.keptFiles()
  }

  private get ledgerWrites(): LedgerWrites {
    return this.host.ledgerWrites()
  }

  private get now(): () => number {
    return this.host.now()
  }

  private get replyDelivery(): ReplyDelivery {
    return this.host.replyDelivery()
  }

  private get slots(): Map<string, SessionSlot> {
    return this.host.slots()
  }

  recordMadeFiles(
    piece: string,
    files: readonly (OfferedFile & { readonly title: string })[],
    addedBy: string,
    at: number,
  ): Promise<readonly ResourceRow[]> {
    return this.keptFiles.recordMadeFiles(piece, files, addedBy, at)
  }

  keptFor<T extends ReplyRefusal = never>(
    conversation: string,
    spelled: readonly string[],
    admitFiles?: (files: readonly OfferedFile[]) => T | null,
  ):
    | { readonly ok: true; readonly files: readonly (OfferedFile & { readonly title: string })[] }
    | { readonly ok: false; readonly refusal: ResourceRefusal | T } {
    return this.keptFiles.keptFor(conversation, spelled, admitFiles)
  }

  keepFilesForSend(
    conversation: string,
    spelled: readonly string[],
  ):
    | { readonly ok: true; readonly files: readonly (OfferedFile & { readonly title: string })[] }
    | { readonly ok: false; readonly refusal: ResourceRefusal } {
    return this.keptFiles.keepFilesForSend(conversation, spelled)
  }

  deliverReply(
    piece: PieceAConversationGave,
    input: { outcome: TaskOutcome; summary: string; needsUserAction: boolean },
    resources: readonly ResourceRow[],
    replier: HostedSession,
    aNewBriefWaited: boolean,
  ): Promise<WhereAReplyWent> {
    return this.replyDelivery.deliverReply(piece, input, resources, replier, aNewBriefWaited)
  }

  keptForItsNextStart(
    giver: string,
    text: string,
    facts: FactsAQueueCarries,
  ): Promise<{ readonly where: WhereHeldWordsWait; readonly queueId?: string }> {
    return new Promise((resolve) => {
      try {
        this.holdUntilItStarts(giver, text, facts, 'work', (where, queueId) =>
          resolve({ where, ...(queueId === undefined ? {} : { queueId }) }),
        )
      } catch (error) {
        console.warn(`runtime host could not hold the reply for ${giver}: ${errorMessage(error)}`)
        resolve({ where: 'nowhere' })
      }
    })
  }

  writeIntoItsLedger(sessionId: string, row: IntoItsLedger, landed?: () => void): void {
    return this.ledgerWrites.writeIntoItsLedger(sessionId, row, landed)
  }

  holdUntilItStarts(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind = 'notice',
    kept?: (where: WhereHeldWordsWait, id?: string) => void,
    id?: string,
    /** Sender and attachment facts when an outbound message is held before starting. */
    left?: WordsForTheNextStart,
  ): void {
    return this.ledgerWrites.holdUntilItStarts(sessionId, text, facts, kind, kept, id, left)
  }

  wordsThisAppHolds(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind,
    id?: string,
    left?: WordsForTheNextStart,
  ): { readonly held: QueuedMessage; readonly row: QueuedMessageEvent } {
    return this.ledgerWrites.wordsThisAppHolds(sessionId, text, facts, kind, id, left)
  }

  routeRequest(
    session: HostedSession,
    event: RuntimeEvent,
    wire: RuntimeEvent,
  ): RuntimeEventMessage | null {
    if (wire.type !== event.type) return null
    const verdict = askedOfTheChannel(event)
    if (verdict === null) return null
    // A plain question is the person's, as it would be in the provider on its own: nothing
    // decides another conversation answers it.
    if (verdict.travels) {
      return this.host.recordOurs(session, {
        type: 'request_routed',
        requestId: verdict.id,
        to: 'a-person',
      })
    }
    const piece =
      session.turnOpened && session.itsTurnDrives !== null
        ? this.deps.store.workById(session.itsTurnDrives)
        : null
    const giver = piece?.owner === session.id ? piece.givenBy : null
    return this.host.recordOurs(session, {
      type: 'request_routed',
      requestId: verdict.id,
      to: 'a-person',
      because: verdict.because,
      ...(giver === null ? {} : { parent: this.host.theOneInItsPlace(giver) }),
    })
  }

  outboundQuestionWords(
    asker: string,
    receiver: string,
    request: Parameters<typeof questionText>[1] & { readonly piece?: string | null },
  ): string {
    const { address, line } = this.questionConversation(asker)
    const task = request.piece == null ? null : this.host.onePieceAsItStandsNow(request.piece)
    return outboundQuestionText(
      { called: this.host.whatToCallTheConversation(asker), address, line },
      {
        ...request,
        prompt: questionPromptForModel(request.prompt, request.files),
        label: request.label ?? task?.label,
        taskTitle: task?.title,
      },
      this.questionConversation(receiver).line,
    )
  }

  async deliverQuestion(
    asked: string,
    parent: string,
    verdict: {
      id: string
      originalOpening: AskLedgerReference
      prompt: string
      questions: readonly UserInputQuestion[]
      files?: SendReceipt['attachments']
      label?: string | null
      piece?: string | null
    },
  ): Promise<{ readonly to: string; readonly state: SendRecipientState }> {
    const piece = verdict.piece ?? null
    const label = verdict.label ?? null
    const about = {
      asks: { asker: asked, requestId: verdict.id, originalOpening: verdict.originalOpening },
      ...(piece === null || label === null ? {} : { aboutPiece: { piece, label } }),
    }
    const facts = { carriedFor: asked, ...about }
    let to = this.host.theOneInItsPlace(parent)
    try {
      const wordsFor = (recipient: string): string =>
        this.outboundQuestionWords(asked, recipient, verdict)
      const deliveryState = (outcome: QueueOutcome): SendRecipientState =>
        outcome.outcome === 'sent'
          ? { kind: 'started' }
          : this.host.stateOfARecordedMessage(to, outcome.messageId)
      const deliverNow = async (): Promise<SendRecipientState> => {
        const outcome = await this.host.queueMessage(
          to,
          wordsFor(to),
          THE_APP_ITSELF,
          [],
          'question',
          facts,
        )
        to = this.host.theOneInItsPlace(to)
        return deliveryState(outcome)
      }
      if (!this.host.takesADeliveryNow(to)) {
        const state = await this.host.afterWhatArrivedFirst<SendRecipientState | null>(
          to,
          async () => {
            to = this.host.theOneInItsPlace(to)
            if (this.host.takesADeliveryNow(to)) return null
            const kept = await this.host.keptUntilItStarts(to, wordsFor(to), facts, 'question')
            await this.host.ensureRunning(to, null)
            await this.slots.get(to)?.session?.flushing
            return deliveryState(kept)
          },
        )
        if (state !== null) return { to, state }
      }
      const state = await deliverNow()
      return { to, state }
    } catch (error) {
      console.warn(
        `runtime host could not deliver ${asked}'s question ${verdict.id} to ${parent}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
      return { to, state: this.host.sendFailedAfterRecording(error) }
    }
  }

  questionWakeIds(asker: string, question: string) {
    const key = Buffer.from(questionKey(asker, question)).toString('base64url')
    return {
      reminder: `msg_owed_${key}`,
      notice: `msg_unanswered_${key}`,
      stoppedNotice: `msg_answerer_stopped_${key}`,
    }
  }

  questionReminderProgress(answererIds: readonly string[], id: string) {
    for (const target of answererIds) {
      const progress = this.deps.store.queuedPromptProgress(target, id, 'an-answer-is-still-owed')
      if (progress !== 'missing') return progress
    }
    return 'missing'
  }

  isAnUnforwardedAppQuestion(
    asker: string,
    id: string,
    answererIds: readonly string[],
    ledgerOf: (conversation: string) => QuestionLedger = this.host.oneLedgerReadPerAnswer(),
  ): boolean {
    const original = ledgerOf(asker).raised.get(id)
    return (
      original?.raisedBy === 'this-app' &&
      original.passedUpFrom === null &&
      !answererIds.some((answerer) =>
        [...ledgerOf(answerer).raised.values()].some((raised) => raised.passedUpFrom === id),
      )
    )
  }

  questionHasStalled(
    asker: string,
    id: string,
    answererIds: readonly string[],
    ledgerOf: (conversation: string) => QuestionLedger = this.host.oneLedgerReadPerAnswer(),
  ): boolean {
    return (
      this.isAnUnforwardedAppQuestion(asker, id, answererIds, ledgerOf) &&
      this.questionReminderProgress(answererIds, this.questionWakeIds(asker, id).reminder) ===
        'turn-ended'
    )
  }

  stalledQuestionRecipient(request: RoutedRequest) {
    if (
      request.parent === null ||
      !REQUEST_IS_OPEN[request.state] ||
      request.escalatedAt !== null ||
      (request.went.is !== 'the-parent' && request.went.is !== 'the-agent-the-asker-named')
    ) {
      return undefined
    }
    const answerer = this.host.theOneInItsPlace(request.parent)
    const answererIds = this.host.theIdsItStandsFor(answerer)
    if (!this.questionHasStalled(request.askedBy, request.requestId, answererIds)) {
      return undefined
    }
    const { address, title } = this.questionConversation(answerer)
    return { address, title }
  }

  wakeForOwedQuestions(
    session: HostedSession,
    terminal: NonNullable<HostedSession['questionWakeDue']>,
  ): void {
    try {
      this.queueOwedQuestionReminders(session, terminal)
    } catch (error) {
      if (!(error instanceof RecordWriteFailed)) {
        console.warn(`Could not check which answers ${session.id} owes: ${errorMessage(error)}`)
      }
    }
  }

  queueOwedQuestionReminders(
    session: HostedSession,
    terminal: NonNullable<HostedSession['questionWakeDue']>,
  ): void {
    const ledgerOf = this.host.oneLedgerReadPerAnswer()
    const owed = this.host.oneOwedReadPerAnswer(ledgerOf)(session.id)
    if (owed.length === 0) return
    const last = this.deps.store.lastEndedTurn(session.id)
    const stoppedByPerson =
      last?.endedAt === terminal.at &&
      last.who === 'a-person' &&
      (last.how === 'it-finished' || last.how === 'it-was-stopped') &&
      this.deps.store.lastAskToStop(session.id, undefined, 'work_interrupted')?.turn ===
        'the-turn-that-ended-last'
    if (
      !stoppedByPerson &&
      (!terminal.completed || last?.how !== 'it-finished' || last.who !== null)
    )
      return

    const waiting = new Set(
      [...session.mailbox, ...session.handingOver].flatMap(({ asks }) =>
        asks === undefined ? [] : [questionKey(asks.asker, asks.requestId)],
      ),
    )
    const answererIds = this.host.theIdsItStandsFor(session.id)
    for (const { askedBy, requestId } of owed) {
      if (waiting.has(questionKey(askedBy, requestId))) continue
      if (!this.isAnUnforwardedAppQuestion(askedBy, requestId, answererIds, ledgerOf)) continue
      const { reminder, notice, stoppedNotice } = this.questionWakeIds(askedBy, requestId)
      const progress = stoppedByPerson
        ? undefined
        : this.questionReminderProgress(answererIds, reminder)
      if (stoppedByPerson || progress === 'turn-ended') {
        void this.tellTheAskerItWentUnanswered(
          session.id,
          askedBy,
          requestId,
          stoppedByPerson ? stoppedNotice : notice,
          stoppedByPerson,
        ).catch((error: unknown) => {
          console.warn(
            `The unanswered-question notice could not reach ${askedBy}: ${errorMessage(error)}`,
          )
        })
      } else if (progress === 'missing') {
        const { address, title } = this.questionConversation(askedBy)
        this.holdUntilItStarts(
          session.id,
          `Question ${requestId} from conversation ${address} · ${title} is still open. Answer it with answer_question, using asked_by ${address}, or give cannot_answer with your reason.`,
          {
            carriedFor: askedBy,
            asks: { asker: askedBy, requestId },
            appNotice: 'an-answer-is-still-owed',
          },
          'question',
          undefined,
          reminder,
        )
      }
    }
  }

  tellAskersTheirAnswererWasArchived(answerers: readonly string[]): void {
    try {
      const ledgerOf = this.host.oneLedgerReadPerAnswer()
      const owedBy = this.host.oneOwedReadPerAnswer(ledgerOf)
      for (const answerer of answerers) {
        const answererIds = this.host.theIdsItStandsFor(answerer)
        for (const { askedBy, requestId } of owedBy(answerer)) {
          if (!this.isAnUnforwardedAppQuestion(askedBy, requestId, answererIds, ledgerOf)) continue
          const { stoppedNotice } = this.questionWakeIds(askedBy, requestId)
          void this.tellTheAskerItWentUnanswered(
            answerer,
            askedBy,
            requestId,
            stoppedNotice,
            true,
          ).catch((error: unknown) => {
            console.warn(
              `The unanswered-question notice could not reach ${askedBy}: ${errorMessage(error)}`,
            )
          })
        }
      }
    } catch (error) {
      if (!(error instanceof RecordWriteFailed)) {
        console.warn(
          `Could not check which answers an archived conversation owes: ${errorMessage(error)}`,
        )
      }
    }
  }

  questionConversation(conversation: string) {
    return describeConversation(
      this.deps.store,
      conversation,
      this.host.theServiceOf(conversation) !== null,
    )
  }

  async tellTheAskerItWentUnanswered(
    answerer: string,
    asker: string,
    question: string,
    id: string,
    stoppedByPerson: boolean,
  ): Promise<void> {
    await this.host.afterWhatArrivedFirst(this.host.theOneInItsPlace(asker), async () => {
      if (this.host.howItsQuestionEnded(asker, question) !== null) return
      const ledgers = this.host.oneLedgerReadPerAnswer()
      if (
        !this.isAnUnforwardedAppQuestion(
          asker,
          question,
          this.host.theIdsItStandsFor(answerer),
          ledgers,
        )
      )
        return
      if (
        stoppedByPerson &&
        !this.host
          .oneOwedReadPerAnswer(ledgers)(answerer)
          .some((owed) => owed.askedBy === asker && owed.requestId === question)
      )
        return
      const to = this.host.theOneInItsPlace(asker)
      const notice = stoppedByPerson ? 'an-answerer-was-stopped' : 'a-question-stayed-unanswered'
      const kept = this.host
        .theIdsItStandsFor(to)
        .some((thread) => this.deps.store.queuedPromptProgress(thread, id, notice) !== 'missing')
      if (kept) return
      const { address, title } = this.questionConversation(answerer)
      const where = await new Promise<WhereHeldWordsWait>((resolve) =>
        this.holdUntilItStarts(
          to,
          stoppedByPerson
            ? `Conversation ${address} · ${title} was stopped by the person before answering question ${question}.`
            : `Conversation ${address} · ${title} didn't answer question ${question} after a reminder.`,
          { unansweredQuestion: { asker, requestId: question }, appNotice: notice },
          'notice',
          resolve,
          id,
        ),
      )
      if (where === 'its-ledger' && !this.host.keptStopped(to)) {
        await this.host.ensureRunning(to, null)
      }
    })
  }

  withdrawQuestion(input: { requestId: string }, by: Caller): WithdrawQuestionOutcome {
    const refused: WithdrawQuestionOutcome = {
      ok: false,
      refusal: refuseQuestion('no-open-question-you-asked-by-that-name', {
        question: input.requestId,
      }),
    }
    const speaking = sessionSpeakingAs(by)
    if (speaking === null) return refused
    const session = this.slots.get(speaking)?.session ?? null
    if (session === null) return refused
    const rows = this.deps.store
      .routedRequestsOf(speaking)
      .filter((one) => one.requestId === input.requestId)
    const open = rows.some((one) => REQUEST_IS_OPEN[one.state])
    const asked = this.deps.store.questionsRaisedIn(speaking).get(input.requestId)
    // Only the caller's own app question may expose its known ending and answer delivery.
    const ended = open || asked?.raisedBy !== 'this-app' ? undefined : rows.at(-1)
    if (ended !== undefined && !REQUEST_IS_OPEN[ended.state]) {
      return {
        ok: false,
        refusal: refuseQuestion('no-open-question-you-asked-by-that-name', {
          question: input.requestId,
          state: ended.state,
          ...(ended.endedAt === null ? {} : { at: ended.endedAt }),
          ...(ended.state === 'answered' || ended.state === 'rejected'
            ? { itsAnswer: this.whereItsAnswerIs(session, input.requestId) }
            : {}),
        }),
      }
    }
    if (!open || asked?.raisedBy !== 'this-app') return refused
    this.host.publishOurs(session, { type: 'question_withdrawn', requestId: input.requestId })
    this.host.theWorldMoved('work')
    return { ok: true, question: input.requestId }
  }

  whereAnAnswerCameFrom(
    asker: string,
    requestId: string,
    answerer: string,
  ): AnAnswersOrigin | null {
    for (const [passedUp, words] of this.deps.store.questionsRaisedIn(answerer)) {
      if (words.passedUpFrom !== requestId) continue
      const decided = this.deps.store.theDecisionOn(answerer, passedUp)
      if (decided?.outcome === 'answered' && decided.by?.who === 'a-person') {
        return 'a-person-answered-it-where-it-was-passed-up'
      }
    }
    const routed = this.deps.store
      .routedRequestsOf(asker)
      .filter((one) => one.requestId === requestId)
      .at(-1)
    return routed?.went.is === 'the-person-the-asker-named' ? 'asked-of-a-person' : null
  }

  whereAnAnswerCameFromSaid(
    asker: string,
    requestId: string,
    answerer: string,
  ): AnAnswersOrigin | null {
    try {
      return this.whereAnAnswerCameFrom(asker, requestId, answerer)
    } catch (error) {
      console.warn(
        `runtime host could not read where the answer to ${requestId} came from: ${errorMessage(error)}`,
      )
      return null
    }
  }

  whereItsAnswerIs(session: HostedSession, requestId: string): AnAnswerOnItsWay {
    const quoting = quotingTheQuestion(requestId)
    const held =
      session.mailbox.some((one) => one.text.includes(quoting)) ||
      this.answersOnTheirWay.has(questionKey(session.id, requestId))
    if (!held) return 'already-sent'
    if (
      this.host.theResetItWaitsFor(
        session.provider,
        this.host.limitAccountOf(session.id, this.now()),
      ) !== null
    )
      return 'held-until-the-limit-resets'
    return session.stopStillAsked === null
      ? 'held-until-this-turn-ends'
      : 'held-and-this-turn-is-stopping'
  }
}
