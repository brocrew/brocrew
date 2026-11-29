import { type Caller, sessionSpeakingAs } from '../conversation-caller'
import {
  type AskOutcome,
  noPieceToAskAbout,
  A_TO_DO_DONE,
  A_TO_DO_NOT_DONE,
  NO_SUCH_QUESTION_TO_ANSWER,
} from '../question-rails'
import type {
  ActionFile,
  QuestionEndedWithItsPieceEvent,
  RaisedQuestion,
  RoutedRequest,
  QuestionRecipient,
  ActionAsked,
} from '../../../shared/question-contracts'
import { outboundOverflowSaid, type PreparedSendText } from '../send-overflow'
import type { AnswerAck, RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import type {
  WorkTakenBackEvent,
  WorkClosedEvent,
  PieceAConversationGave,
} from '../../../shared/task-contracts'
import { type PassedUpCopies, AN_ENDING_WAITS_OUT_STARTS } from './server-requests'
import {
  type IntoItsLedger,
  aQuestionKey,
  type WhatAGiverHolds,
  type HowItWasTakenBack,
} from './deliveries'
import type { WorkRow, ResourceRow, SessionStore } from '../../db/session-store'
import type { SessionSlot, TheWordsOfAQuestion } from './session-slot'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import { givenByAConversation } from '../../../shared/tasks'
import type { TheCopiesRefusal } from './host-command-contracts'
import { type UnreadQuestion, REQUEST_IS_OPEN } from '../../../shared/questions'
import { rowsUnreadOnce, type RowsUnread } from '../../db/rows-unread'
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
  oneQuestionReadPerAnswer(unread?: RowsUnread): (id: string) => ReadonlyMap<string, RaisedQuestion>
  pieceForPersonOrParentAsk(
    conversation: string,
    named: string | null,
    who: QuestionRecipient,
  ): Pick<HeldPiece, 'piece' | 'label' | 'giver' | 'root'> | null
  pieceNamed(spelled: string): WorkRow | null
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
  theIdsItStandsFor(sessionId: string): readonly string[]
  theOneInItsPlace(sessionId: string): string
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
  readonly store: Pick<
    SessionStore,
    'conversationsHoldingACopyOf' | 'piecesOwnedBy' | 'routedRequestsOf'
  >
}

/** Asking a person to do something, ending a piece and its copies, and the notices that take back what a later fact made false. */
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
   * A piece's ending row, written into its owner's ledger in ONE transaction with a row ending each
   * of `copies` ({@link theCopiesToEnd}), so neither is down without the other. ⚑ A write that fails
   * writes neither, and is the owner's as any row of its is: a running owner is no longer recorded
   * and is still shown the row ({@link publishOurs}); one nothing runs is warned. ⚑ A holder still
   * starting is refused before this, but for a service whose queued piece ends: that start holds its
   * next ordinal, so its row is written once it lands, and it has no copies to end.
   */
  endThePiece(
    owner: string,
    row: WorkTakenBackEvent | WorkClosedEvent,
    ending: QuestionEndedWithItsPieceEvent['ending'],
    copies: PassedUpCopies,
  ): void {
    this.writeThePiecesEnding(owner, row, ending, copies)()
  }

  /**
   * {@link endThePiece}'s rows, written in their own transaction, or in the caller's when it has one,
   * so they go with whatever else it writes. Answers what to show once that transaction commits.
   */
  writeThePiecesEnding(
    owner: string,
    row: WorkTakenBackEvent | WorkClosedEvent,
    ending: QuestionEndedWithItsPieceEvent['ending'],
    copies: PassedUpCopies,
  ): () => void {
    return this.host.writeRecord(owner, 'events', () => {
      const itsRow = this.appendInTheTransaction(owner, row)
      const theirs = this.endTheCopies(copies, ending)
      return () => {
        itsRow()
        theirs()
      }
    })
  }

  appendInTheTransaction(conversation: string, event: IntoItsLedger): () => void {
    return this.host.ledgerWrites().appendInTheTransaction(conversation, event)
  }

  theNamedChildPiece(piece: string): WorkRow | null {
    const row = this.host.pieceNamed(piece)
    return row !== null && row.parent !== null ? row : null
  }

  /**
   * Before `row`'s piece ends, for a caller that may end it: the starts under way of the
   * conversations holding an open copy passed up of its owner's questions about it, waited out —
   * each until it has arrived, and at most {@link AN_ENDING_WAITS_OUT_STARTS} in a row. ⚑ No
   * clock of its own (card 197): a start ends on its launch's progress window, its exit, a cancel
   * or the quit, and a slow PC's start that is still moving is not a reason to refuse the ending. A start holds its conversation's next ordinal, so a copy's row cannot go in the piece's
   * transaction until then ({@link theCopiesToEnd}). ⛔ `null` when no such start is under way, and
   * the caller then goes on in the same tick: an ending with nothing to wait for is not deferred,
   * so it reaches its giver in the order it always has.
   */
  untilTheCopiesCanBeEnded(row: WorkRow | null): Promise<void> | null {
    const starting = this.theStartsAnEndingWaitsFor(row)
    if (row === null || starting.length === 0) return null
    return this.waitOutTheStarts(row, starting)
  }

  /** {@link untilTheCopiesCanBeEnded}'s rounds, once a start is under way. */
  private async waitOutTheStarts(row: WorkRow, startingNow: readonly SessionSlot[]): Promise<void> {
    let starting = startingNow
    for (let round = 0; round < AN_ENDING_WAITS_OUT_STARTS && starting.length > 0; round++) {
      await Promise.all(starting.map((slot) => slot.arrived))
      starting = this.theStartsAnEndingWaitsFor(row)
    }
  }

  /**
   * The starts {@link untilTheCopiesCanBeEnded} waits out for `row`. ⚑ None for a piece that has
   * ended, whose refusal is said at once; ⚑ none where a ledger cannot be read, which the ending
   * says once it is admitted.
   */
  private theStartsAnEndingWaitsFor(row: WorkRow | null): readonly SessionSlot[] {
    if (row === null) return []
    const folded = this.deps.store.piecesOwnedBy(row.owner).find((one) => one.piece === row.piece)
    if (folded === undefined || !TASK_IS_OPEN[folded.state]) return []
    const copies = this.whatWasPassedUpAbout(row.owner, row.piece)
    return copies.ok ? this.theStartsUnderWay(copies.copies) : []
  }

  /**
   * The slots whose start is under way of the conversations holding `copies` — and of `owner`, when
   * there are copies to end with its piece.
   */
  private theStartsUnderWay(copies: PassedUpCopies, owner?: string): readonly SessionSlot[] {
    const conversations = new Set(copies.map((one) => one.passer))
    if (owner !== undefined && copies.length > 0) conversations.add(owner)
    return [...conversations].flatMap((conversation) => {
      const slot = this.host.slots().get(conversation)
      return slot !== undefined && slot.session === null ? [slot] : []
    })
  }

  /**
   * The open copies passed up of `owner`'s questions about `piece` ({@link whatWasPassedUpAbout}),
   * read in the synchronous stretch that ends the piece, before anything of it is written — or the
   * rail that refuses the ending, so nothing is written: a conversation whose row the ending must
   * write is starting, and that row could not go in the piece's transaction; or the questions could
   * not all be read, and a copy might stay open. The caller has waited such starts out first
   * ({@link untilTheCopiesCanBeEnded}).
   */
  theCopiesToEnd(
    owner: string,
    piece: string,
  ):
    | { readonly ok: true; readonly copies: PassedUpCopies }
    | {
        readonly ok: false
        readonly because: TheCopiesRefusal
        readonly detail?: { readonly unreadQuestion: UnreadQuestion }
      } {
    const read = this.whatWasPassedUpAbout(owner, piece)
    if (!read.ok)
      return {
        ok: false,
        because: 'its-questions-could-not-all-be-read',
        detail: { unreadQuestion: read.unreadQuestion },
      }
    if (this.theStartsUnderWay(read.copies, owner).length > 0) {
      return { ok: false, because: 'a-conversation-with-its-questions-is-starting' }
    }
    return read
  }

  /**
   * The copies still open of the questions `owner` asked about `piece` that were passed up, and of
   * those copies passed up in turn, each with the conversation that passed it up. ⚑ A question
   * passed up names no piece, so its own ledger's fold cannot end it. ⚑ Read before the transaction
   * that ends them, in the same synchronous stretch, where the store answers from what it keeps;
   * a ledger's routings are read only where it passed one up. An unread result names the ledger or row that
   * could not be read: a copy might stay open, so the piece does not end.
   */
  private whatWasPassedUpAbout(
    owner: string,
    piece: string,
  ):
    | { readonly ok: true; readonly copies: PassedUpCopies }
    | { readonly ok: false; readonly unreadQuestion: UnreadQuestion } {
    let reading: { ledger: string; question?: string } = { ledger: owner }
    let failure: UnreadQuestion | undefined
    const counted = rowsUnreadOnce()
    const unread: RowsUnread = {
      in: (ledger) => (row, cause) => {
        counted.in(ledger)(row, cause)
        failure ??= {
          ledger,
          ...(typeof row === 'number' ? { row } : {}),
          cause: cause ?? 'the question record could not be decoded',
        }
      },
      get count() {
        return counted.count
      },
      get ledgersSkipped() {
        return counted.ledgersSkipped
      },
    }
    const questions = this.host.oneQuestionReadPerAnswer(unread)
    const raisedIn = (ledger: string): ReadonlyMap<string, RaisedQuestion> => {
      reading = { ledger }
      return questions(ledger)
    }
    const routings = new Map<string, readonly RoutedRequest[]>()
    const routedIn = (conversation: string): readonly RoutedRequest[] => {
      const kept = routings.get(conversation)
      if (kept !== undefined) return kept
      if (reading.ledger !== conversation) reading = { ledger: conversation }
      const read = this.deps.store.routedRequestsOf(conversation, unread)
      routings.set(conversation, read)
      return read
    }
    const copies: { readonly passer: string; readonly requestId: string }[] = []
    try {
      const toFollow = [...raisedIn(owner)]
        .filter(([, words]) => words.piece === piece)
        .map(([requestId]) => ({ askedBy: owner, requestId }))
      const followed = new Set<string>()
      for (let asked = toFollow.shift(); asked !== undefined; asked = toFollow.shift()) {
        const key = aQuestionKey(asked.askedBy, asked.requestId)
        if (followed.has(key)) continue
        followed.add(key)
        reading = { ledger: asked.askedBy, question: asked.requestId }
        const parent =
          routedIn(asked.askedBy)
            .filter((one) => one.requestId === asked.requestId)
            .at(-1)?.parent ?? null
        // ⚑ The one it went to, or the one that took its place, passed it up — and so did each
        // conversation whose questions hold a copy of it, whatever its routing names.
        const passers = new Set([
          ...(parent === null
            ? []
            : this.host.theIdsItStandsFor(this.host.theOneInItsPlace(parent))),
          ...this.deps.store.conversationsHoldingACopyOf(asked.requestId),
        ])
        for (const passer of passers) {
          for (const [passedUp, words] of raisedIn(passer)) {
            if (words.passedUpFrom !== asked.requestId) continue
            reading = { ledger: passer, question: passedUp }
            const open = routedIn(passer).some(
              (one) => one.requestId === passedUp && REQUEST_IS_OPEN[one.state],
            )
            if (open) copies.push({ passer, requestId: passedUp })
            toFollow.push({ askedBy: passer, requestId: passedUp })
          }
        }
      }
    } catch (error) {
      failure ??= { ...reading, cause: errorMessage(error) }
    }
    return failure === undefined ? { ok: true, copies } : { ok: false, unreadQuestion: failure }
  }

  /**
   * Inside the transaction that writes a piece's ending, a row ending each copy
   * {@link whatWasPassedUpAbout} found, as the piece ended. Answers what to do once it commits.
   */
  endTheCopies(
    copies: PassedUpCopies,
    ending: QuestionEndedWithItsPieceEvent['ending'],
  ): () => void {
    const written = copies.map(({ passer, requestId }) =>
      this.appendInTheTransaction(passer, {
        type: 'question_ended_with_its_piece',
        requestId,
        ending,
      }),
    )
    return () => {
      for (const show of written) show()
    }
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
