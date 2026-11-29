import type {
  ActionAsked,
  QuestionAskedEvent,
  QuestionRecipient,
  RequestRoutedEvent,
} from '../../../shared/question-contracts'
import type { AgentMessageKind } from '../../../shared/work-report-contracts'
import {
  type AnAnswersOrigin,
  type AskOutcome,
  aToDoAnsweredText,
  answerText,
  noPieceToAskAbout,
  questionKey,
  refuseQuestion,
} from '../question-rails'
import {
  type AnswerDelivery,
  type IntoItsLedger,
  type WhereHeldWordsWait,
  anAnswerKeptForItsStart,
  whyItWasNotDelivered,
} from './deliveries'
import type { AnsweredQuestion } from '../../../shared/human-answer-contracts'
import { type AskLedgerReference, askLedgerReference } from '../../../shared/ask-delivery-contracts'
import {
  type Caller,
  type RuntimeEventSink,
  THE_APP_ITSELF,
  sessionSpeakingAs,
} from '../conversation-caller'
import { DO_IT_HERE, MOVE_IT } from '../../../shared/move-request'
import type { FactsAQueueCarries, TheStopItsWordsAsked } from '../message-records'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { HeldPiece } from '../spawn-rails'
import type { HostedSession, WordsForTheNextStart } from './hosted-session'
import {
  INLINE_TEXT_LIMIT,
  type PreparedSendFiles,
  type PreparedSendText,
  outboundOverflowSaid,
  sendFilesSaid,
  sendOverflowAttachment,
} from '../send-overflow'
import type {
  MailboxKind,
  QueuedMessageEvent,
  TranscriptEvent,
  UserDecisionEvent,
} from '../../../shared/conversation-events'
import type { MoveOffer } from '../../../shared/move-contracts'
import type {
  QueueOutcome,
  ResumedSession,
  RuntimeChangeMessage,
  RuntimeEventMessage,
} from '../../../shared/runtime-ipc'
import type { QueuedMessage } from '../queued-message'
import { AN_AGENT_THIS_APP_CANNOT_NAME } from '../reply-rails'
import { REPLY_SUMMARY_LIMIT } from '../../../shared/reply-summary-limit'
import type { RuntimeHostDeps } from '../host-dependencies'
import { type SendFacts, sendReceipt } from '../send-receipt'
import type { SendReceipt, SendRecipientState } from '../../../shared/tool-outcome'
import type { SessionSlot, TheWordsOfAQuestion } from './session-slot'
import type { UserInputQuestion } from '@brobot2/runtime'
import type { WorkRow } from '../../db/session-store'
import { newAskedQuestionId } from '../../db/ids'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { RecordWriteFailed } from '../record-write'
import { originalMoveRequest, previousMoveDecision } from '../../database/sqlite/ledger/move-reads'

/** What QuestionsItRaises reaches in RuntimeHost, each read only when called. */
interface QuestionsItRaisesHost {
  reconcileWork(holders?: ReadonlySet<string>): void
  slots(): Map<string, SessionSlot>
  answersOnTheirWay(): Set<string>
  now(): number
  aPersonsWindowTakesIt(sessionId: string, window: RuntimeEventSink | null): ResumedSession | null
  appendInTheTransaction(conversation: string, event: IntoItsLedger): () => void
  deliverQuestion(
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
  ): Promise<{ readonly to: string; readonly state: SendRecipientState }>
  emitOurs(session: HostedSession, message: RuntimeEventMessage): void
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  headOf(text: string, limit: number): number
  heldBy(conversation: string): readonly HeldPiece[]
  holdUntilItStarts(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind?: MailboxKind,
    kept?: (where: WhereHeldWordsWait, id?: string) => void,
    id?: string,
    left?: WordsForTheNextStart,
  ): void
  itIsAService(conversation: string): boolean
  nameByItsWork(conversation: string): string
  nameByItsWorkUnder(conversation: string, piece: string | null): string
  pieceNamed(spelled: string): WorkRow | null
  prepareFilesForSend(
    sender: string,
    paths: readonly string[],
    piece?: string,
  ): Promise<PreparedSendFiles>
  prepareTextForSend(
    sender: string,
    field: string,
    text: string,
    piece?: string,
  ): Promise<PreparedSendText>
  publishOurs(session: HostedSession, event: QuestionAskedEvent | RequestRoutedEvent): void
  questionDestination(address: string): string | null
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
  receiptForSend(facts: SendFacts): ReturnType<typeof sendReceipt>
  recordAskRows(
    session: HostedSession,
    events: (generation: number, ordinal: number) => readonly TranscriptEvent[],
  ): RuntimeEventMessage[]
  rememberWordsHeldAtAStop(sessionId: string, held: QueuedMessage): void
  runsNow(sessionId: string): boolean
  sendFailedAfterRecording(error: unknown): Extract<SendRecipientState, { kind: 'cannot-run' }>
  takesADeliveryNow(sessionId: string): boolean
  theOneInItsPlace(sessionId: string): string
  theStopForAHeldAnswer(
    asker: string,
    messageId: string | null,
    stopAs: Caller | null,
  ): { readonly stop: TheStopItsWordsAsked | null; readonly held: boolean }
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  whereAnAnswerCameFromSaid(
    asker: string,
    requestId: string,
    answerer: string,
  ): AnAnswersOrigin | null
  withWhatItsStopLeft<T extends { readonly stop: TheStopItsWordsAsked | null }>(
    asked: T,
  ): Promise<T>
  wordsThisAppHolds(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind,
    id?: string,
    left?: WordsForTheNextStart,
  ): { readonly held: QueuedMessage; readonly row: QueuedMessageEvent }
  writeRecord<T>(sessionId: string, table: string, write: () => T): T
}

type QuestionsItRaisesDeps = Pick<RuntimeHostDeps, 'store'>

/** The questions a conversation raises: their words, their delivery, and their answers put back. */
export class QuestionsItRaises {
  constructor(
    private readonly readDeps: () => QuestionsItRaisesDeps,
    private readonly host: QuestionsItRaisesHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): QuestionsItRaisesDeps {
    return this.readDeps()
  }

  /**
   * 🔴 **D-009 · the words of a question this app asked** — ⚑ **D-017 · R6: the asker's own
   * `question_asked` row**, whether it is running or not and whatever run asked it, so a question
   * that survived a stop can still be answered and quoted back. ⚑ `undefined` for a provider's own
   * request, which has no such row: the person answers it at its card.
   */
  theWordsOf(askedBy: string, requestId: string): TheWordsOfAQuestion | undefined {
    const asked = this.deps.store.questionsRaisedIn(askedBy).get(requestId)
    // ⛔ **Only this app's own question**: the `raised` read holds the provider's requests too.
    if (asked?.raisedBy !== 'this-app') return undefined
    return {
      asked: askedBy,
      ...(asked.move === undefined ? {} : { move: asked.move }),
      ...(asked.action === undefined ? {} : { action: asked.action }),
      piece: asked.piece,
      parts: asked.questions.map((one) => one.id),
      prompt: asked.prompt,
      questions: asked.questions,
    }
  }

  /**
   * 🔴 **Put the ANSWER back into the conversation that asked, when its turn has moved on**
   * (591, HO-082 §2) — {@link deliverQuestion} pointed down the same edge in the other direction.
   *
   * ## ⛔ Why there is a delivery at all
   *
   * ⚠️ **`437`'s mechanism is a promise this process holds**, and a promise reaches a model only
   * while the call awaiting it is still open. ⛔ Once the bound passes, settling it is a no-op that
   * nobody reads — which is exactly why both answer doors used to REFUSE a late answer rather than
   * take one. ⚑ **HO-082 §2 ruled that they must take it**: *a question outlives the turn that
   * asked it, and an answer given hours later reaches the agent.* **The only thing that reaches a
   * conversation outside a call is a turn.**
   *
   * ## ⚑ It goes through `queueMessage`, which is reuse rather than a shortcut
   *
   * ⚠️ **{@link deliverQuestion}'s argument, unchanged one direction over**: work arrives as a
   * `user_turn`, a reply arrives the same way, so does a question — and so does the answer to one.
   * `queueMessage` already sends when the target is idle, holds when it is busy, records both in
   * the ledger and renders in both providers' transcripts.
   *
   * 🔴 **`'notice'`, and neither of the other two** — see `MAILBOX_KINDS`.
   *
   *  - ⛔ **Never `'work'`.** Criterion 13's singleton refuses a second work message to a busy
   *    child, so the answer would be dropped exactly when the worker has the most going on — the
   *    shape `394` refused for a question and `400` refused again for a notice.
   *  - ⛔ **Never `'question'`.** Nothing is blocked on the worker and there is no request id for
   *    it to answer; the id in the words is the one it ASKED, which it may not answer.
   *  - ⚑ **A notice is the app telling a conversation something it observed**, and what it
   *    observed here is that somebody answered. ⚠️ {@link MAILBOX_KINDS}' own note said that was
   *    *"today, that work it gave out has stopped being driven"*; this is its second producer and
   *    that note now says so.
   *
   * ⚑ **Called as {@link THE_APP_ITSELF}**, so the answer lands as words this app carries — and no
   * message is work since D-016: a piece is given only by `give_work`.
   *
   * ## ⚠️ `carriedFor` only when a CONVERSATION answered
   *
   * ⛔ **A person's answer carries none**, which is `reply-rails`' rule about a stall read the
   * other way: the field says *these words came from that conversation*, and for a person there is
   * no conversation to name. ⚑ A parent's answer names the parent, exactly as a routed question
   * names the child.
   *
   * The decision precedes delivery. For an ordinary agent answer to its settled, stopped asker,
   * this commits the decision and held words together, then starts the asker.
   */
  async deliverAnswer(
    held: {
      readonly asked: string
      readonly piece: string | null
      readonly prompt: string
      readonly action?: ActionAsked
      readonly decisionForStoppedAsker?: UserDecisionEvent
    },
    requestId: string,
    answeredBy: string | null,
    answers: readonly { readonly part: string; readonly answer: readonly string[] }[] | null,
    /** ⚑ **D-009** — why it could not be answered, in the words of the one that declined. */
    said: string | null = null,
    /** ⚑ **D-017 · R5** — the window of the person who answered, whose start this is. */
    window: RuntimeEventSink | null = null,
    /**
     * Who answered, unless they said to let the asker's running turn finish: that turn is asked to
     * stop so the answer is read now, when they may stop the asker.
     */
    stopAs: Caller | null = null,
    files: SendReceipt['attachments'] = [],
  ): Promise<{
    readonly kept: string | null
    readonly stop: TheStopItsWordsAsked | null
    /** Held behind the asker's running turn, to go as that turn ends. */
    readonly held: boolean
    readonly delivery?: AnswerDelivery
  }> {
    const nothingToStop = stopAs === null ? null : ({ stop: 'not-needed', askedOf: null } as const)
    // ⚑ **D-016 · said by its label**, the name the asker knows the piece by.
    const label = held.piece === null ? null : (this.deps.store.workById(held.piece)?.label ?? null)
    // ⚑ **D-016 · commit 7 · R3 — the answerer by the piece it owns**; `null` is a person. ⚑ F033 ·
    // the one above the piece it was asked under, when it holds one: the piece it gave it from.
    const answerer =
      answeredBy === null ? null : this.host.nameByItsWorkUnder(answeredBy, held.piece)
    // ⚑ A to-do answered Done or Can't do it says who answered: the person, or the agent for them.
    const aToDo =
      held.action === undefined || answers === null
        ? null
        : aToDoAnsweredText(answerer, { id: requestId, prompt: held.prompt, label }, answers)
    const body =
      aToDo ??
      answerText(
        answerer,
        { id: requestId, prompt: held.prompt, label },
        answers,
        said,
        // ⚑ **F026 — where an agent's answer came from**, when not from it alone.
        answeredBy === null || answers === null
          ? null
          : this.host.whereAnAnswerCameFromSaid(held.asked, requestId, answeredBy),
      )
    const text = body + sendFilesSaid(files)
    // 🔴 **624 · the two arms carry DIFFERENT subjects, because the words are different
    // people's** (`HO-095` §6.1). ⛔ **An agent's answer is that agent's words, carried** —
    // {@link UserTurnEvent.relayedFrom}, the heading the roster names, `413`'s shape
    // unchanged. ⚑ **A person's answer has no conversation to attribute to**, so before this
    // dispatch the arm published `{}` and the row read *You* with **Cancel it** on it, in the
    // transcript of the worker that had asked the question — `591`'s own delivery meeting
    // `615`'s defect one door over.
    //
    // ⚠️ **Not both**, and the ternary is where that is decided rather than in the renderer:
    // a row is either somebody's words this app is carrying or this app's own report, and a
    // row claiming both would be two answers to *whose words are these*.
    const answerOnly = said ?? answers?.map((part) => part.answer.join(', ')).join('\n') ?? ''
    const answeredQuestion: AnsweredQuestion = {
      requestId,
      answeredBy,
      answer: answerOnly.slice(0, this.host.headOf(answerOnly, REPLY_SUMMARY_LIMIT)),
      ...(said === null ? {} : { cannotAnswer: true }),
      ...(answerOnly.length > REPLY_SUMMARY_LIMIT ? { clipped: true } : {}),
    }
    const whose: FactsAQueueCarries =
      answeredBy === null
        ? { appNotice: 'an-answer-to-a-question' as const, answeredQuestion }
        : { carriedFor: answeredBy, answeredQuestion }
    // ⚑ **D-016 · commit 6 · R4 — and the piece it is about**, which the asker's turn drives.
    const facts: FactsAQueueCarries =
      held.piece === null || label === null
        ? whose
        : { ...whose, aboutPiece: { piece: held.piece, label } }
    // ⚑ **D-017 · R10 — an asker that could never be reopened is the one in its place**, as any
    // delivery reads it: the answer is held for, and starts, the conversation that runs — never a
    // ledger nothing will start again.
    const asker = this.host.theOneInItsPlace(held.asked)
    // ⚑ **D-017 · R1 — the asker is running: the answer goes straight in**, as any message to a
    // running conversation does — and one that stops under it is started again ({@link queueAs}).
    if (this.host.takesADeliveryNow(asker)) {
      let to = asker
      let delivery: QueueOutcome
      // ⚑ **F020 — on its way** while the delivery decides, so a withdraw meanwhile is told it is.
      const onItsWay = questionKey(asker, requestId)
      this.host.answersOnTheirWay().add(onItsWay)
      try {
        this.host.aPersonsWindowTakesIt(asker, window)
        delivery = await this.host.queueMessage(
          asker,
          text,
          THE_APP_ITSELF,
          [],
          'notice',
          facts,
          undefined,
          (recipient) => {
            to = recipient
          },
        )
      } catch (error) {
        console.warn(
          `runtime host could not deliver the answer to ${requestId} into ${asker}: ${errorMessage(error)}`,
        )
        // ⛔ **Never lost**: it waits for the asker's next start — in its mailbox if it still runs.
        // ⚑ The notice lane is the hold's default; what it reports is the id it held them under.
        to = this.host.theOneInItsPlace(to)
        const heldAs: { id?: string; where?: WhereHeldWordsWait } = {}
        try {
          this.host.holdUntilItStarts(to, text, facts, undefined, (where, id) => {
            heldAs.where = where
            heldAs.id = id
          })
        } catch (failure) {
          if (!(failure instanceof RecordWriteFailed)) throw failure
          heldAs.where = 'nowhere'
        }
        const running = this.host.runsNow(to)
        const heldWhileRunning = running && heldAs.where !== 'nowhere'
        return {
          kept: heldWhileRunning
            ? null
            : this.anAnswerKept(to, error, held.piece, heldAs.where, held.action !== undefined),
          ...(heldWhileRunning
            ? heldAs.id === undefined
              ? {}
              : { delivery: { to, taskLabel: label, kind: 'held', queueId: heldAs.id } }
            : { delivery: { to, taskLabel: label, ...this.host.sendFailedAfterRecording(error) } }),
          ...(await this.host.withWhatItsStopLeft(
            this.host.theStopForAHeldAnswer(to, heldAs.id ?? null, stopAs),
          )),
        }
      } finally {
        this.host.answersOnTheirWay().delete(onItsWay)
      }
      // ⚑ Held behind a running turn, and its answerer did not say to let that turn finish.
      if (delivery.outcome === 'queued') {
        return {
          kept: null,
          delivery: { to, taskLabel: label, kind: 'held', queueId: delivery.messageId },
          ...(await this.host.withWhatItsStopLeft(
            this.host.theStopForAHeldAnswer(to, delivery.messageId, stopAs),
          )),
        }
      }
      return {
        kept: null,
        stop: nothingToStop,
        held: false,
        delivery: { to, taskLabel: label, kind: 'sent' },
      }
    }
    let heldId: string | undefined
    let heldWhere: WhereHeldWordsWait | undefined
    if (held.decisionForStoppedAsker !== undefined) {
      const decision = held.decisionForStoppedAsker
      const words = this.host.wordsThisAppHolds(asker, text, facts, 'notice')
      const shows = this.host.writeRecord(asker, 'events', () => [
        this.host.appendInTheTransaction(asker, decision),
        this.host.appendInTheTransaction(asker, { ...words.row, forItsNextStart: true }),
      ])
      for (const show of shows) show()
      this.host.rememberWordsHeldAtAStop(asker, words.held)
      heldId = words.held.id
      this.host.theWorldMoved('work')
    } else {
      this.host.holdUntilItStarts(asker, text, facts, undefined, (where, id) => {
        heldWhere = where
        heldId = id
      })
    }
    try {
      await this.host.ensureRunning(asker, window)
      // ⚑ Unless it landed behind a turn that start began first — words already on their way in, or
      // a start already under way — where it waits as it would behind any running turn.
      return {
        // ⚑ Started, but nothing was written for it to read: the answer reached nobody.
        kept:
          heldWhere === 'nowhere'
            ? this.anAnswerKept(asker, null, held.piece, heldWhere, held.action !== undefined)
            : null,
        ...(heldId === undefined
          ? {}
          : { delivery: { to: asker, taskLabel: label, kind: 'held', queueId: heldId } }),
        ...(await this.host.withWhatItsStopLeft(
          this.host.theStopForAHeldAnswer(asker, heldId ?? null, stopAs),
        )),
      }
    } catch (error) {
      console.warn(
        `runtime host could not start ${asker} for the answer to ${requestId}: ${errorMessage(error)}`,
      )
      // ⚑ **Card 584** — the answer waits for a start now: a wait on it is the reminder's to wake.
      this.host.reconcileWork(new Set([asker]))
      return {
        kept: this.anAnswerKept(asker, error, held.piece, heldWhere, held.action !== undefined),
        delivery: { to: asker, taskLabel: label, ...this.host.sendFailedAfterRecording(error) },
        stop: nothingToStop,
        held: false,
      }
    }
  }

  /** ⚑ **D-017 · R1** — {@link anAnswerKeptForItsStart}, with the asker named and the reason read. */
  private anAnswerKept(
    asker: string,
    error: unknown,
    /** ⚑ **F033** — the piece the question was asked under, if any. */
    piece: string | null,
    /** Where the answer's words were put; `nowhere` is a record that would not take them. */
    where?: WhereHeldWordsWait,
    /** A to-do's answer is told in a short line on its card. */
    aToDo = false,
  ): string {
    let name: string | null = null
    try {
      // ⚑ **D-016 · commit 7 · R3 — by the piece it owns**: nothing else in the sentence names it.
      // ⚑ F033 · the one it asked under.
      name = this.host.nameByItsWorkUnder(asker, piece)
    } catch {
      // ⚠️ A name that cannot be read costs the name, never the sentence.
    }
    if (name === AN_AGENT_THIS_APP_CANNOT_NAME) name = null
    const who = name ?? 'The asking conversation'
    // ⚑ Kept only if its row is down.
    if (where === 'nowhere') return `${who} wasn't told: saving it failed.`
    if (aToDo) return `${who} gets it on its next start.`
    return anAnswerKeptForItsStart(
      name ?? 'the conversation that asked',
      whyItWasNotDelivered(error),
    )
  }

  private prepareMoveOffer(
    session: HostedSession,
    moveTo: string,
  ): { ok: true; move: MoveOffer } | { ok: false; refusal: ReturnType<typeof refuseQuestion> } {
    if (session.moveRequestTurn === null && session.moveRequestRowPending) {
      return { ok: false, refusal: refuseQuestion('move-offer-is-held') }
    }
    const original = this.deps.store.atomically(() => {
      const current = session.moveRequestTurn
      if (current === null) return null
      const message = originalMoveRequest(this.deps.store, session.id, current.id)
      return message === null ? null : { message, id: current.id }
    })
    const named = this.host.questionDestination(moveTo)
    const destination = named === null ? moveTo : this.host.theOneInItsPlace(named)
    if (original === null || destination === session.id) {
      return { ok: false, refusal: refuseQuestion('move-offer-not-available') }
    }
    if (
      this.deps.store.recordedOne(destination) === null ||
      this.host.theOneInItsPlace(destination) !== destination
    ) {
      return { ok: false, refusal: refuseQuestion('move-offer-not-available') }
    }
    const move = {
      destination,
      destinationName: this.host.nameByItsWork(destination),
      sourceTurnId: original.id,
    }
    if (previousMoveDecision(this.deps.store, session.id, move) !== null) {
      return { ok: false, refusal: refuseQuestion('move-offer-not-available') }
    }
    return { ok: true, move }
  }

  /**
   * 🔴 **A worker asks the conversation that gave it work for a decision, and keeps the work**
   * (437, criterion 29, HO-019 §1).
   *
   * ## ⛔ The destination is DERIVED and there is no argument for it
   *
   * ⚑ **`reply_to_parent`'s rule, one verb over and for the same reason** — HO-015 §1.3: *"the
   * runtime derives and validates the destination from the durable task edge. The model names which
   * task it is finishing, never who to send it to."* ⚠️ A question that let a worker name who to ask
   * would be an addressing primitive an agent could aim, and the reach `431` measured would be live
   * again. ⚑ **D-016 · the edge is the PIECE's**: the conversation that gave it — and for a root, whose
   * giver is a person, the question goes to a person (spec D15), which is how a conversation a person
   * started gains the person route; so does one about work it took on for a person (commit 6).
   *
   * ⛔ **So NOTHING about messaging moves for this verb.** {@link withinMessagingReach} is untouched,
   * {@link mayCommand} is untouched: the words travel as {@link THE_APP_ITSELF}, exactly as a reply
   * does.
   *
   * ## 🔴 The edge is the PIECE's and NOT the chain's
   *
   * ⚠️ `the-parent` is {@link PieceRow.giver} — the conversation that gave this piece.
   *
   * ## ⛔ It NO LONGER holds the turn, and `603` is what made that safe (608, HO-084 §4)
   *
   * ⚠️ **`437` awaited an answer here, and the await WAS the mechanism.** A provider-raised
   * question keeps its child's turn open — both adapters sit on the request and neither emits a
   * `turn` — so the fold never reached its stall branch and the work derived `working`
   * throughout. ⛔ **A verb that returned immediately ended the turn**, and the fold then said
   * `stalled` with `turn_ended`: *"its turn ended and it replied nothing"* — the words `624`
   * replaced, see {@link UNDRIVEN_SENTENCES} — which is false of a
   * worker that asked. ⚑ **So the hold bought one thing and only one: it kept the fold from
   * lying.**
   *
   * 🔴 **`603` built the condition the fold was missing** — the state `609` renamed
   * `waiting-on-an-answer`, `true` in {@link TASK_IS_OPEN}, composed above both folds by
   * {@link composeWhatEachPieceIsWaitingOn} — so every surface that reports a piece's state now
   * reports *waiting on an answer* over whatever the fold left. ⛔ **The hold's whole reason is therefore gone**, which is `HO-084` §4 in as many words:
   * *"a task now has a condition distinct from its lifecycle, so the blocking goes."*
   *
   * ⚠️ **And it never covered the whole case even while it stood.** The five-minute bound ended
   * this CALL and — since `591` — left the QUESTION open, so the turn ended underneath an
   * answerable question anyway; all the hold ever bought was that it happened LATER. ⛔ **`608`
   * removed a delay in front of a case that already happened**, never a guarantee.
   *
   * ## 🔴 The answer arrives as a TURN, and that is the load-bearing fact
   *
   * ⛔ **A worker that asks now ends its turn.** ⚑ The answer reaches it through
   * {@link deliverAnswer} and `queueMessage`, which SENDS when the receiver is idle and HOLDS when
   * it is busy — so a conversation whose turn has ended takes a NEW one carrying the words.
   *
   * ⚠️ **Measured rather than assumed, and measured BEFORE the hold came off** (`608` §3):
   * `the-turn-that-no-longer-waits.test.ts` asks, lets the worker's turn END, answers, and finds a
   * `user_turn` in the worker's own ledger with NO `message_queued` beside it — which is the
   * observable difference between the sent path and the held one. ⛔ **If that were not true,
   * every question asked after this dispatch would be silently stranded** — the row would read
   * `waiting-on-an-answer`, the answer would be delivered, and nobody would ever read it. ⚑ A test
   * asserting
   * that {@link deliverAnswer} was CALLED would not have said so.
   *
   * ## ⚠️ The order of the writes, and there is no fourth
   *
   *  1. **The question row, into the WORKER's ledger** — the words, so `list_questions` can render
   *     them after a resume. `394`'s gap, closed for this origin at the moment it is created.
   *  2. **The routing row, beside it** — which is what makes the parent able to answer at all, and
   *     it is written whether or not the parent is running. ⛔ `394`'s ruling: *"a durable row that
   *     waited on somebody being there to read it would be lost exactly when the parent went
   *     first."*
   *  3. **Delivery, best effort** — and a parent with no slot costs nobody the question.
   *
   * ⛔ **`437`'s fourth step was the bounded wait, and `608` deleted it with the number behind
   * it.** ⚑ An expiry was already *a successful call with nothing to report* — standing rule 13's
   * own distinction — and the call now returns that way immediately. ⚠️ The three writes above are
   * unchanged: `394`'s durability is what makes a question answerable at all and none of it
   * depended on anybody waiting.
   *
   * ## 🔴 What ends a question, and it is still the ledger (591, HO-082 §2)
   *
   * ⚑ **A question ends when it is answered, when the piece it belongs to is taken back, or when the
   * app holding it goes away — and never on elapsed time.** ⛔ `591` took the clock out of
   * both answer doors; `608` took the clock out.
   *
   * > ⚑ **A question outlives the turn that asked it. An answer given hours later reaches the
   * > agent.**
   *
   * ⚑ **D-017 · R6 — the asker's own `question_asked` row is what makes that route exist**
   * ({@link theWordsOf}): the words, so a late answer can quote the question back and can never fall
   * through to a provider with an id it never minted.
   *
   * ⚑ **`437`'s reason for holding the turn open was re-derived rather than assumed** (HO-082
   * §3.1), and the re-derivation is what surfaced the gap: `591` wrote it down, `HO-085` read it,
   * `603` built the condition it named, and this removed the hold.
   */
  async raiseAQuestion(
    input: {
      moveTo?: string
      /**
       * ⚑ **D-016 · the piece it is about, by label or id — `null` when it named none.** ⚑ For the
       * two ends that are about work, `null` is inferred as the one piece the asker holds that has
       * reached it, when exactly one has (its root counts; D-022 · R4); a question to an agent may
       * be about none (plan §3.6).
       */
      piece: string | null
      question: string
      resources?: readonly string[]
      options: readonly string[]
      /** 🔴 **611 · who the asker said it is for** (HO-088 §2) — see {@link QuestionRecipient}. */
      who: QuestionRecipient
      /** 🔴 **D-009 · F012 — the agent it is for**, by conversation id, when {@link who} is `an-agent`. */
      agent: string | null
      /** It asks a person to do something, with these files kept for its piece (`request_action`). */
      action?: ActionAsked
      actionOverflowSaid?: string
    },
    by: Caller,
  ): Promise<AskOutcome> {
    // ⚠️ **A person holds no piece, and that is the ordinary answer rather than an exemption** —
    // `replyToParent`'s shape exactly. Pieces belong to conversations an agent is speaking as;
    // nobody else holds any, so there is no such work.
    const speaking = sessionSpeakingAs(by)
    if (speaking === null) {
      return { ok: false, refusal: noPieceToAskAbout(input.piece ?? '', []) }
    }
    // A named question goes to an existing conversation or its replacement.
    const named = input.agent ?? ''
    const agent = named === '' ? '' : this.host.theOneInItsPlace(named)
    if (
      input.who === 'an-agent' &&
      (agent === '' ||
        (!this.host.slots().has(agent) && this.deps.store.recordedOne(agent) === null))
    ) {
      return {
        ok: false,
        refusal: refuseQuestion('no-agent-you-can-ask-by-that-name', { agent: named }),
      }
    }
    const opened = this.host.slots().get(speaking)?.session ?? null
    if (opened === null) {
      return { ok: false, refusal: noPieceToAskAbout(input.piece ?? '', []) }
    }
    const aboutWork = input.who !== 'an-agent' && input.moveTo === undefined
    const known =
      input.who === 'an-agent' && input.piece !== null ? this.host.pieceNamed(input.piece) : null
    const piece =
      input.who === 'an-agent'
        ? known === null
          ? null
          : { piece: known.piece, label: known.label, giver: null, root: false }
        : aboutWork || input.piece !== null
          ? this.pieceForPersonOrParentAsk(speaking, input.piece, input.who)
          : null
    if ((input.piece !== null || aboutWork) && piece === null) {
      const held =
        input.who === 'the-parent' && input.piece === null
          ? this.host
              .heldBy(speaking)
              .filter((one) => one.received)
              .map((one) => one.label)
          : []
      return { ok: false, refusal: noPieceToAskAbout(input.piece ?? '', held) }
    }
    const went = input.who
    let answerer: string | null = null
    if (went === 'the-parent') {
      const giver = piece?.giver ?? null
      if (giver === null) {
        return { ok: false, refusal: refuseQuestion('no-conversation-gave-this-work') }
      }
      answerer = this.host.theOneInItsPlace(giver)
    } else if (went === 'an-agent') {
      answerer = agent
    }
    let move: MoveOffer | undefined
    if (input.moveTo !== undefined) {
      if (input.who !== 'a-person' || input.agent !== null)
        return { ok: false, refusal: refuseQuestion('move-offer-not-available') }
      const prepared = this.prepareMoveOffer(opened, input.moveTo)
      if (!prepared.ok) return prepared
      move = prepared.move
    }
    const files = await this.host.prepareFilesForSend(speaking, input.resources ?? [], piece?.piece)
    if (!files.ok) return { ok: false, refusal: files.refusal, resourceFailure: true }
    const prepared: PreparedSendText =
      input.action === undefined
        ? await this.host.prepareTextForSend(speaking, 'question', input.question, piece?.piece)
        : { ok: true, text: input.question }
    if (!prepared.ok) return { ok: false, refusal: prepared.refusal, resourceFailure: true }
    const overflowOptions =
      move === undefined &&
      input.options.reduce((total, option) => total + option.length, 0) > INLINE_TEXT_LIMIT
    const options = move === undefined ? input.options : [MOVE_IT, DO_IT_HERE]
    const offered = overflowOptions
      ? await this.host.prepareTextForSend(
          speaking,
          'options',
          options.map((choice, index) => `Option ${index + 1}: ${choice}`).join('\n\n'),
          piece?.piece,
        )
      : null
    if (offered !== null && !offered.ok)
      return { ok: false, refusal: offered.refusal, resourceFailure: true }
    const optionFiles =
      offered?.overflow === undefined ? [] : [sendOverflowAttachment(offered.overflow)]
    const attachments = [
      ...files.files,
      ...(prepared.overflow === undefined ? [] : [sendOverflowAttachment(prepared.overflow)]),
      ...optionFiles,
    ]
    const prompt =
      (prepared.preview ?? prepared.text) +
      (optionFiles.length === 0 ? '' : '\n\nRead the full choices before answering.')
    // Its files were kept while the conversation went on, so it records through the session it has
    // now, and a stop in between is the same refusal as before.
    const session = this.host.slots().get(speaking)?.session ?? null
    if (session === null) {
      return { ok: false, refusal: noPieceToAskAbout(input.piece ?? '', []) }
    }
    const requestId = newAskedQuestionId()
    // ⛔ **One part, built here rather than taken from the caller** (437). ⚑ The shape is
    // `answer_question`'s per-part payload. ⚠️ **`allowOther` is set only where there is a list to be other THAN**: with no
    // options the part is free-form already, and claiming an escape from an empty list would be a
    // second spelling of the same fact.
    const questions: readonly UserInputQuestion[] = [
      {
        id: 'answer',
        prompt,
        options: options.map((label, index) => ({
          label: overflowOptions ? `Option ${index + 1}` : label,
        })),
        ...(move === undefined && input.options.length > 0 ? { allowOther: true } : {}),
      },
    ]
    const raised: QuestionAskedEvent = {
      type: 'question_asked',
      ...(move === undefined ? {} : { move }),
      ...(input.action === undefined ? { files: attachments } : { action: input.action }),
      requestId,
      // ⚑ **D-009** — absent for a peer question about no piece (`QuestionAskedEvent.piece`).
      ...(piece === null ? {} : { piece: piece.piece, label: piece.label }),
      prompt,
      questions,
    }
    // The stored parent is the answerer for an agent-addressed question. Person-addressed
    // questions have no answerer in this field.
    const route: RequestRoutedEvent = {
      type: 'request_routed',
      requestId,
      to: went,
      ...(answerer === null ? {} : { parent: answerer }),
    }
    let originalOpening: AskLedgerReference | undefined
    if (answerer !== null && (went === 'the-parent' || went === 'an-agent')) {
      const [question, opening] = this.host.recordAskRows(session, (generation, ordinal) => [
        raised,
        { ...route, originalOpening: askLedgerReference(session.id, generation, ordinal + 1) },
      ])
      if (opening?.event.type === 'request_routed') originalOpening = opening.event.originalOpening
      if (question !== undefined) this.host.emitOurs(session, question)
      if (opening !== undefined) this.host.emitOurs(session, opening)
    } else {
      const rows = this.host.recordAskRows(session, () => [raised, route])
      for (const row of rows) this.host.emitOurs(session, row)
    }
    // Only an agent-addressed question goes through agent delivery.
    this.host.theWorldMoved('work')
    let delivery: Extract<AskOutcome, { ok: true }>['delivery']
    if (answerer !== null && originalOpening !== undefined) {
      const { to, state } = await this.host.deliverQuestion(speaking, answerer, {
        id: requestId,
        originalOpening,
        prompt,
        questions,
        files: attachments,
        ...(piece === null ? {} : { piece: piece.piece, label: piece.label }),
      })
      delivery = this.host.receiptForSend({
        recorded: { kind: 'question', id: requestId, taskLabel: piece?.label ?? null },
        to,
        state,
        attachments,
      })
    }
    // ⛔ **No `answered`, no `waitedForMs` and no post-wait ledger read** (608) — see
    // {@link AskOutcome}. ⚑ All three described the wait: what arrived during it, how long it
    // lasted, and what the row said at the end of it. ⚠️ A field that can only ever carry one
    // value is a number that outlived its derivation, which is what this dispatch removed the
    // constant for.
    //
    // ⚠️ **And no `parent`, which `437` returned and nothing ever read** — found reviewing this
    // dispatch's own diff. ⛔ Surfacing it would be a DISCLOSURE rather than a tidy-up: a worker
    // is not shown its parent's session id anywhere else, and `437` §2 measures that.
    // 🔴 **638 · the work moved** — `raiseAQuestion` opens the `answers` half: `question_asked` names
    // a piece, so that piece reads `waiting-on-an-answer` on the holder's list AND the giver's.
    // ⛔ **The children half is not the only one that composes a piece's state**: `answers` and
    // `aPerson` do too, and a surface reading a row cannot tell which half moved it.
    return {
      ok: true,
      question: requestId,
      went,
      // ⚑ **D-016 · commit 6** — from the root flag: work taken on for a person also has a person
      // for its giver, and `reply_to_parent` DOES finish it.
      aboutItsRoot: piece !== null && piece.root,
      ...(delivery === undefined ? {} : { delivery }),
      attachments: input.action?.files ?? attachments,
      overflowSaid:
        (input.actionOverflowSaid ??
          (prepared.overflow === undefined ? '' : outboundOverflowSaid(prepared.overflow))) +
        (optionFiles.length === 0 ? '' : ' The full choices are kept in the options file.'),
    }
  }

  pieceForPersonOrParentAsk(
    conversation: string,
    named: string | null,
    who: QuestionRecipient,
  ): Pick<HeldPiece, 'piece' | 'label' | 'giver' | 'root'> | null {
    if (named === null && who === 'a-person') {
      const root =
        this.deps.store.rootOf(conversation) ??
        this.deps.store.ensurePersonalRoot(conversation, this.host.now())
      return { piece: root.piece, label: root.label, giver: null, root: true }
    }
    const held = this.host.heldBy(conversation)
    if (named !== null) {
      const piece = held.find((one) => one.piece === named || one.label === named)
      if (piece === undefined) return null
      if (who === 'the-parent' && !piece.received && this.host.itIsAService(conversation))
        return null
      return piece
    }
    const received = held.filter((one) => one.received)
    return received.length === 1 ? (received[0] ?? null) : null
  }
}
