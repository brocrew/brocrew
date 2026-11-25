import { type Caller, sessionSpeakingAs } from '../conversation-caller'
import {
  type AskOutcome,
  noPieceToAskAbout,
  A_TO_DO_DONE,
  A_TO_DO_NOT_DONE,
  NO_SUCH_QUESTION_TO_ANSWER,
} from '../question-rails'
import type { ActionFile, QuestionRecipient, ActionAsked } from '../../../shared/question-contracts'
import { outboundOverflowSaid, type PreparedSendText } from '../send-overflow'
import type { AnswerAck, RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import type {
  WorkTakenBackEvent,
  WorkClosedEvent,
  PieceAConversationGave,
} from '../../../shared/task-contracts'
import { type IntoItsLedger, type WhatAGiverHolds, type HowItWasTakenBack } from './deliveries'
import type { ResourceRow, SessionStore } from '../../db/session-store'
import type { SessionSlot, TheWordsOfAQuestion } from './session-slot'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import { givenByAConversation } from '../../../shared/tasks'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { type WhatMadeItFalse, aNoticeALaterFactRetracted } from '../reply-rails'
import type { HostedSession } from './hosted-session'
import type { QueuedMessage } from '../queued-message'
import type { LedgerWrites } from './ledger-writes'
import type { UserInputResponse } from '@brobot2/runtime'
import type { OfferedFile, ResourceRefusal } from '../../resources/resources'
import type { HeldPiece } from '../spawn-rails'

/** What ActionsAndTakeBacks reaches in RuntimeHost, each read only when called. */
interface ActionsAndTakeBacksHost {
  slots(): Map<string, SessionSlot>
  heldAtAStop(): Map<string, QueuedMessage[]>
  ledgerWrites(): Pick<LedgerWrites, 'appendInTheTransaction'>
  startupRepairs(): Set<string>
  now(): number
  aPersonAnswersAQuestionThisAppAsked(
    askedBy: string,
    requestId: string,
    asked: TheWordsOfAQuestion,
    response: UserInputResponse,
    by: Caller,
  ): Promise<AnswerAck>
  keepFilesForSend(
    conversation: string,
    spelled: readonly string[],
  ):
    | { readonly ok: true; readonly files: readonly (OfferedFile & { readonly title: string })[] }
    | { readonly ok: false; readonly refusal: ResourceRefusal }
  pieceForPersonOrParentAsk(
    conversation: string,
    named: string | null,
    who: QuestionRecipient,
  ): Pick<HeldPiece, 'piece' | 'label' | 'giver' | 'root'> | null
  prepareTextForSend(
    sender: string,
    field: string,
    text: string,
    piece?: string,
  ): Promise<PreparedSendText>
  publishStateIfChanged(session: HostedSession): void
  raiseAQuestion(
    input: {
      moveTo?: string
      piece: string | null
      question: string
      resources?: readonly string[]
      options: readonly string[]
      who: QuestionRecipient
      agent: string | null
      action?: ActionAsked
      actionOverflowSaid?: string
    },
    by: Caller,
  ): Promise<AskOutcome>
  recordMadeFiles(
    piece: string,
    files: readonly (OfferedFile & { readonly title: string })[],
    addedBy: string,
    at: number,
  ): Promise<readonly ResourceRow[]>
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

  /**
   * A to-do the caller asks the person to do (`request_action`), about a piece it holds: kept as a
   * question routed to a person, so it is in their queue and its piece waits on it, with `files`
   * kept for that piece first. The person answers it Done or Can't do it ({@link answerAction}),
   * and the caller is told once. ⚑ A file kept before a refusal is harmless.
   */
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

  /**
   * A person's answer to a to-do this app asked them on an agent's behalf: done or not, with a
   * note. ⚑ Answered as a question is, so the agent that asked is told once. ⛔ A request that is
   * no to-do is answered as no such question.
   */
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

  /**
   * A piece's ending row, written into its owner's ledger. ⚑ A write that fails is the owner's as
   * any row of its is: a running owner is no longer recorded and is still shown the row
   * ({@link publishOurs}); one nothing runs is warned. ⚑ A service whose queued piece ends while it
   * starts holds its next ordinal, so the row is written once that start lands.
   */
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

  /**
   * 🔴 **703 · the notices a LATER FACT made false — taken back before the giver holding them reads
   * them** (`698` F-A, under `690`'s R32: *the app may withdraw its own UNREAD notice when a later fact
   * makes it false*) — the facts are {@link WhatMadeItFalse}, and each reaches every notice about the
   * work the giver will still read ({@link theNoticesItWillStillRead}).
   *
   * ⚑ **The cases, measured** (`703` §1): a busy giver asked the holder about its work, and read
   * *"…is not being worked on"* while the holder was running on its question; it withdrew the work,
   * and read *"…It has not been answered"* about it; the holder answered, and the giver read that line
   * and then the answer. ⚑ **D-016 · and its new brief**, which drives the holder as its question
   * does.
   *
   * ⛔ **No receipt beside them: the push's own stands** — {@link SessionStore.workReportedTo} skips
   * only an abandoned message's. 🔴 **719 · PM ruling R69 — the giver's own QUESTION is a telling**
   * (`711` F-1): *"A notice taken back because the GIVER'S OWN act made it false (its question about
   * the work) is recorded as a telling"* — ⚑ and since D-016 so is its own new brief, by the same
   * rule. ⚑ A closed piece is owed nothing, so the closings need nothing more. ⚠️ The slot's
   * {@link HostedSession.toldAboutStall} already holds the piece, so the slot and the ledger agree.
   *
   * ⚠️ **Asked INSIDE the giver's chain**, so a notice composed before the fact and queued after it
   * is found too. It never throws: {@link HostedSession.telling}'s promise that the chain cannot
   * break — and the name is read before anything is taken back.
   */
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

  /**
   * ⚑ **D-017 · R3 — {@link takeBackWhatALaterFactMadeFalse} for a giver that is not live**: on its way
   * out, or stopped. ⚑ Its notices wait for its next start — still in the mailbox of a stop that has
   * not handed them on, handed on ({@link heldAtAStop}), or, stopped, recorded by an earlier run of
   * this app, whose row is all that holds them — and the same ones are taken back, by the same rule:
   * that start never sends them. ⚠️ Synchronous — nothing is being told to a conversation that is
   * not running.
   */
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

  /**
   * ⚑ **703 · every notice about this work still held for this conversation, but those a flush is
   * handing over** (`703`'s review). ⛔ What is on the wire cannot be taken back, so it is left
   * ({@link HostedSession.handingOver}: since D-027 a turn's worth), and a notice that would be read
   * after the fact made it false is reached — ⚑ one a flush took for its turn and has not handed
   * over yet included: the flush then sends the rest without it ({@link holdsQueued}).
   */
  private theNoticesItWillStillRead(parent: WhatAGiverHolds, piece: string): QueuedMessage[] {
    return parent.mailbox.filter(
      (one) =>
        !parent.handingOver.includes(one) &&
        one.kind === 'notice' &&
        (one.authorship.work?.piece === piece ||
          (one.authorship.appNotice === 'a-work-wait-needs-attention' && one.about === piece)),
    )
  }

  /**
   * 🔴 **703 · F-A — the giver ASKED the holder about its work** (`698` F-A; PM: *"R32's rule
   * applies"*). ⚑ `message_agent` calls it once a message naming a piece this caller gave has been
   * SENT — ⛔ never when it is only held (`703`'s review: the holder has not seen it, and the push is
   * still true). ⚠️ The piece is re-read here, by the caller that gave it, rather than trusted from
   * the tool.
   */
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
