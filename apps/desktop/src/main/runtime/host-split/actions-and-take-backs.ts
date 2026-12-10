import { type Caller, sessionSpeakingAs } from '../conversation-caller'
import {
  type AskOutcome,
  noPieceToAskAbout,
  A_TO_DO_DONE,
  A_TO_DO_NOT_DONE,
  NO_SUCH_QUESTION_TO_ANSWER,
} from '../question-rails'
import type { ActionFile } from '../../../shared/question-contracts'
import { outboundOverflowSaid } from '../send-overflow'
import type { AnswerAck, RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import type {
  WorkTakenBackEvent,
  WorkClosedEvent,
  PieceAConversationGave,
} from '../../../shared/task-contracts'
import { type IntoItsLedger, type WhatAGiverHolds, type HowItWasTakenBack } from './deliveries'
import type { SessionStore } from '../../db/session-store'
import type { SessionSlot, TheWordsOfAQuestion } from './session-slot'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import { givenByAConversation } from '../../../shared/tasks'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { type WhatMadeItFalse, aNoticeALaterFactRetracted } from '../reply-rails'
import type { HostedSession } from './hosted-session'
import type { QueuedMessage } from '../queued-message'
import type { LedgerWrites } from './ledger-writes'
import type { GiveWorkDoors } from './give-work-doors'
import type { MovesAndAnswers } from './moves-and-answers'
import type { QuestionDelivery } from './question-delivery'
import type { QuestionsItRaises } from './questions-a-conversation-raises'

/** What ActionsAndTakeBacks reaches in RuntimeHost, each read only when called. */
interface ActionsAndTakeBacksHost {
  slots(): Map<string, SessionSlot>
  heldAtAStop(): Map<string, QueuedMessage[]>
  ledgerWrites(): Pick<LedgerWrites, 'appendInTheTransaction'>
  startupRepairs(): Set<string>
  now(): number
  aPersonAnswersAQuestionThisAppAsked: MovesAndAnswers['aPersonAnswersAQuestionThisAppAsked']
  keepFilesForSend: QuestionDelivery['keepFilesForSend']
  pieceForPersonOrParentAsk: QuestionsItRaises['pieceForPersonOrParentAsk']
  prepareTextForSend: GiveWorkDoors['prepareTextForSend']
  publishStateIfChanged(session: HostedSession): void
  raiseAQuestion: QuestionsItRaises['raiseAQuestion']
  recordMadeFiles: QuestionDelivery['recordMadeFiles']
  settleBeforeUse(owner: string): Promise<void>
  takeQueuedBack(session: HostedSession, queued: QueuedMessage, why?: HowItWasTakenBack): void
  theWordsOf(askedBy: string, requestId: string): TheWordsOfAQuestion | undefined
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  whatToCallTheConversation(conversation: string): string
  whatWaitsForItsStart(sessionId: string, messageId: string): QueuedMessage | undefined
  whatItsLedgerHoldsForItsStart(sessionId: string): readonly QueuedMessage[]
  writeIntoItsLedger(sessionId: string, row: IntoItsLedger, landed?: () => void): void
  writeRecord<T>(sessionId: string, table: string, write: () => T): T
  writeTheRecord<T>(sessionId: string, table: string, write: () => Promise<T>): Promise<T>
}

type ActionsAndTakeBacksDeps = {
  readonly store: Pick<SessionStore, 'piecesOwnedBy'>
}

/** Asking a person to do something, ending a piece, and the notices that take back what a later fact made false. */
export class ActionsAndTakeBacks {
  constructor(
    private readonly readDeps: () => ActionsAndTakeBacksDeps,
    private readonly host: ActionsAndTakeBacksHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): ActionsAndTakeBacksDeps {
    return this.readDeps()
  }

  async requestAnAction(
    input: {
      readonly piece: string | null
      readonly action: string
      readonly files: readonly string[]
    },
    by: Caller,
  ): Promise<AskOutcome> {
    const speaking = sessionSpeakingAs(by)
    if (speaking === null || this.host.slots().get(speaking)?.session == null) {
      return { ok: false, refusal: noPieceToAskAbout(input.piece ?? '', []) }
    }
    const piece = this.host.pieceForPersonOrParentAsk(speaking, input.piece, 'a-person')
    if (piece === null) {
      return { ok: false, refusal: noPieceToAskAbout(input.piece ?? '', []) }
    }
    const kept = this.host.keepFilesForSend(speaking, input.files)
    if (!kept.ok) return { ok: false, refusal: kept.refusal, resourceFailure: true }
    const at = this.host.now()
    const rows = await this.host.writeTheRecord(speaking, 'work_resource', () =>
      this.host.recordMadeFiles(piece.piece, kept.files, speaking, at),
    )
    const files: readonly ActionFile[] = rows.map((one) => ({
      resource: one.resource,
      name: one.name,
    }))
    const prepared = await this.host.prepareTextForSend(
      speaking,
      'action',
      input.action,
      piece.piece,
    )
    if (!prepared.ok) return { ok: false, refusal: prepared.refusal, resourceFailure: true }
    const overflow = prepared.overflow
    const actionFiles =
      overflow !== undefined && 'file' in overflow
        ? [...files, { resource: overflow.file.resource, name: overflow.file.name }]
        : files
    return this.host.raiseAQuestion(
      {
        piece: piece.piece,
        question: prepared.preview ?? prepared.text,
        ...(overflow === undefined ? {} : { actionOverflowSaid: outboundOverflowSaid(overflow) }),
        options: [A_TO_DO_DONE, A_TO_DO_NOT_DONE],
        who: 'a-person',
        agent: null,
        action: { files: actionFiles },
      },
      by,
    )
  }

  async answerAction(
    sessionId: string,
    requestId: string,
    done: boolean,
    note: string | null,
    by: Caller,
  ): Promise<AnswerAck> {
    if (this.host.startupRepairs().has(sessionId)) await this.host.settleBeforeUse(sessionId)
    const asked = this.host.theWordsOf(sessionId, requestId)
    if (asked?.action === undefined) {
      return { outcome: 'refused', reason: NO_SUCH_QUESTION_TO_ANSWER, stillOpen: false }
    }
    const said = note?.trim() ?? ''
    return this.host.aPersonAnswersAQuestionThisAppAsked(
      sessionId,
      requestId,
      asked,
      {
        kind: 'answer',
        answers: {
          answer: done ? A_TO_DO_DONE : A_TO_DO_NOT_DONE,
          ...(said === '' ? {} : { note: said }),
        },
      },
      by,
    )
  }

  endThePiece(owner: string, row: WorkTakenBackEvent | WorkClosedEvent): void {
    this.writeThePiecesEnding(owner, row)()
  }

  /**
   * {@link endThePiece}'s row, written in its own transaction, or in the caller's when it has one,
   * so it goes with whatever else it writes. Answers what to show once that transaction commits.
   */
  writeThePiecesEnding(owner: string, row: WorkTakenBackEvent | WorkClosedEvent): () => void {
    return this.host.writeRecord(owner, 'events', () => this.appendInTheTransaction(owner, row))
  }

  appendInTheTransaction(conversation: string, event: IntoItsLedger): () => void {
    return this.host.ledgerWrites().appendInTheTransaction(conversation, event)
  }

  takeBackWhatALaterFactMadeFalse(piece: PieceAConversationGave, fact: WhatMadeItFalse): void {
    const slot = this.host.slots().get(piece.giver)
    const parent = slot?.phase === 'live' ? slot.session : null
    if (parent === null) {
      this.takeBackWhatWaitsForTheGiversStart(piece, fact, slot?.session ?? null)
      return
    }
    parent.telling = parent.telling.then(() => {
      try {
        const unread = this.theNoticesItWillStillRead(parent, piece.piece)
        if (unread.length === 0) return
        const detail = aNoticeALaterFactRetracted(
          fact,
          this.host.whatToCallTheConversation(piece.owner),
        )
        for (const one of unread)
          this.host.takeQueuedBack(parent, one, { reason: 'retracted', detail })
        this.host.publishStateIfChanged(parent)
      } catch (error) {
        console.warn(
          `runtime host could not take back what ${parent.id} was told about ${piece.piece}: ${errorMessage(
            error,
          )}`,
        )
      }
    })
  }

  private takeBackWhatWaitsForTheGiversStart(
    piece: PieceAConversationGave,
    fact: WhatMadeItFalse,
    stopping: HostedSession | null,
  ): void {
    const giver = piece.giver
    try {
      const handedOn = this.host.heldAtAStop().get(giver) ?? []
      const recorded =
        stopping === null
          ? this.host
              .whatItsLedgerHoldsForItsStart(giver)
              .filter((one) => !handedOn.some((held) => held.id === one.id))
          : []
      const unread = this.theNoticesItWillStillRead(
        {
          mailbox: [...(stopping?.mailbox ?? []), ...handedOn, ...recorded],
          handingOver: stopping?.handingOver ?? [],
        },
        piece.piece,
      )
      if (unread.length === 0) return
      const detail = aNoticeALaterFactRetracted(
        fact,
        this.host.whatToCallTheConversation(piece.owner),
      )
      for (const one of unread) {
        if (stopping !== null && stopping.mailbox.includes(one)) {
          this.host.takeQueuedBack(stopping, one, { reason: 'retracted', detail })
          continue
        }
        if (this.host.whatWaitsForItsStart(giver, one.id) === undefined) continue
        this.host.writeIntoItsLedger(giver, {
          type: 'message_unqueued',
          messageId: one.id,
          reason: 'retracted',
          detail,
          text: one.text,
          ...(one.attachments.length > 0 ? { attachments: [...one.attachments] } : {}),
          ...one.authorship,
        })
      }
      this.host.theWorldMoved('work')
    } catch (error) {
      console.warn(
        `runtime host could not take back what ${giver} was told about ${piece.piece}: ${errorMessage(
          error,
        )}`,
      )
    }
  }

  private theNoticesItWillStillRead(parent: WhatAGiverHolds, piece: string): QueuedMessage[] {
    return parent.mailbox.filter(
      (one) =>
        !parent.handingOver.includes(one) &&
        one.kind === 'notice' &&
        (one.authorship.work?.piece === piece ||
          (one.authorship.appNotice === 'a-work-wait-needs-attention' && one.about === piece)),
    )
  }

  takeBackWhatItsQuestionMadeFalse(
    input: { readonly agent: string; readonly piece: string },
    by: Caller,
  ): void {
    const asking = sessionSpeakingAs(by)
    if (asking === null) return
    const piece = this.deps.store
      .piecesOwnedBy(input.agent)
      .find((one) => one.piece === input.piece && one.giver === asking)
    if (piece === undefined || !givenByAConversation(piece) || !TASK_IS_OPEN[piece.state]) return
    this.takeBackWhatALaterFactMadeFalse(piece, 'asked-about-it')
  }
}
