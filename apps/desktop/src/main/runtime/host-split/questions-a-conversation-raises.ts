import type {
  ActionAsked,
  QuestionAskedEvent,
  QuestionRecipient,
  RequestRoutedEvent,
} from '../../../shared/question-contracts'
import {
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
  anAnswerKeptForItsServer,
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
import type { HeldPiece } from '../spawn-rails'
import type { HostedSession, WordsForTheNextStart } from './hosted-session'
import {
  type PreparedSendText,
  outboundOverflowSaid,
  sendFilesSaid,
  sendOverflowAttachment,
} from '../send-overflow'
import type {
  MailboxKind,
  QueuedMessageEvent,
  UserDecisionEvent,
} from '../../../shared/conversation-events'
import type { RecordedMoveOffer } from '../../../shared/move-contracts'
import type {
  QueueOutcome,
  ResumedSession,
  RuntimeChangeMessage,
  RuntimeEventMessage,
} from '../../../shared/runtime-ipc'
import type { QueuedMessage } from '../queued-message'
import { AN_AGENT_THIS_APP_CANNOT_NAME } from '../reply-rails'
import { INLINE_TEXT_CHARS, PREVIEW_CHARS } from '../../../shared/text-budgets'
import type { RuntimeHostDeps } from '../host-dependencies'
import { type SendFacts, sendReceipt } from '../send-receipt'
import type { SendReceipt, SendRecipientState } from '../../../shared/tool-outcome'
import type { SessionSlot, TheWordsOfAQuestion } from './session-slot'
import type { UserInputQuestion } from '@brobot2/runtime'
import { newAskedQuestionId } from '../../ids'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { RecordWriteFailed } from '../record-write'
import type { WorkRow } from '../../db/session-store'
import { originalMoveRequest, previousMoveDecision } from '../../database/index'
import { distinctMoveFiles, exactMoveExcerpt } from '../move-request'
import { resolveResource } from '../../resources/resources'
import type { AskRecording } from './ask-recording'
import type { GiveWorkDoors } from './give-work-doors'
import type { QuestionDelivery } from './question-delivery'
import type { StopAsks } from './stop-asks'
import type { SendAndQueue } from './send-and-queue'

/** What QuestionsItRaises reaches in RuntimeHost, each read only when called. */
interface QuestionsItRaisesHost {
  reconcileWork(holders?: ReadonlySet<string>): void
  slots(): Map<string, SessionSlot>
  answersOnTheirWay(): Set<string>
  now(): number
  aPersonsWindowTakesIt(sessionId: string, window: RuntimeEventSink | null): ResumedSession | null
  appendInTheTransaction(conversation: string, event: IntoItsLedger): () => void
  deliverQuestion: QuestionDelivery['deliverQuestion']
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
  prepareFilesForSend: GiveWorkDoors['prepareFilesForSend']
  prepareTextForSend: GiveWorkDoors['prepareTextForSend']
  questionDestination(address: string): string | null
  queueMessage: SendAndQueue['queueMessage']
  receiptForSend(facts: SendFacts): ReturnType<typeof sendReceipt>
  startsOnceItsServerIsBack(conversation: string): boolean
  recordAskRows: AskRecording['recordRows']
  rememberWordsHeldAtAStop(sessionId: string, held: QueuedMessage): void
  runsNow(sessionId: string): boolean
  sendFailedAfterRecording(error: unknown): Extract<SendRecipientState, { kind: 'cannot-run' }>
  takesADeliveryNow(sessionId: string): boolean
  theOneInItsPlace(sessionId: string): string
  theStopForAHeldAnswer: StopAsks['theStopForAHeldAnswer']
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  whereAnAnswerCameFromSaid: QuestionDelivery['whereAnAnswerCameFromSaid']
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

  theWordsOf(askedBy: string, requestId: string): TheWordsOfAQuestion | undefined {
    const asked = this.deps.store.questionsRaisedIn(askedBy).get(requestId)
    if (asked?.raisedBy !== 'this-app') return undefined
    return {
      asked: askedBy,
      ...(asked.move === undefined ? {} : { move: asked.move }),
      ...(asked.action === undefined ? {} : { action: asked.action }),
      piece: asked.piece,
      parts: asked.questions.map((one) => one.id),
      prompt: asked.prompt,
      ...(asked.files === undefined ? {} : { files: asked.files }),
      questions: asked.questions,
    }
  }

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
    said: string | null = null,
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
    const label = held.piece === null ? null : (this.deps.store.workById(held.piece)?.label ?? null)
    const answerer =
      answeredBy === null ? null : this.host.nameByItsWorkUnder(answeredBy, held.piece)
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
        answeredBy === null || answers === null
          ? null
          : this.host.whereAnAnswerCameFromSaid(held.asked, requestId, answeredBy),
      )
    const text = body + sendFilesSaid(files)
    const answerOnly = said ?? answers?.map((part) => part.answer.join(', ')).join('\n') ?? ''
    const answeredQuestion: AnsweredQuestion = {
      requestId,
      answeredBy,
      answer: answerOnly.slice(0, this.host.headOf(answerOnly, PREVIEW_CHARS)),
      ...(said === null ? {} : { cannotAnswer: true }),
      ...(answerOnly.length > PREVIEW_CHARS ? { clipped: true } : {}),
    }
    const whose: FactsAQueueCarries =
      answeredBy === null
        ? { appNotice: 'an-answer-to-a-question' as const, answeredQuestion }
        : { carriedFor: answeredBy, answeredQuestion }
    const facts: FactsAQueueCarries =
      held.piece === null || label === null
        ? whose
        : { ...whose, aboutPiece: { piece: held.piece, label } }
    const asker = this.host.theOneInItsPlace(held.asked)
    if (this.host.takesADeliveryNow(asker)) {
      let to = asker
      let delivery: QueueOutcome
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
      return {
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
      this.host.reconcileWork(new Set([asker]))
      return {
        kept: this.anAnswerKept(asker, error, held.piece, heldWhere, held.action !== undefined),
        delivery: { to: asker, taskLabel: label, ...this.host.sendFailedAfterRecording(error) },
        stop: nothingToStop,
        held: false,
      }
    }
  }

  private anAnswerKept(
    asker: string,
    error: unknown,
    piece: string | null,
    where?: WhereHeldWordsWait,
    /** A to-do's answer is told in a short line on its card. */
    aToDo = false,
  ): string {
    let name: string | null = null
    try {
      name = this.host.nameByItsWorkUnder(asker, piece)
    } catch {
      // ⚠️ A name that cannot be read costs the name, never the sentence.
    }
    if (name === AN_AGENT_THIS_APP_CANNOT_NAME) name = null
    const who = name ?? 'The asking conversation'
    if (where === 'nowhere') return `${who} wasn't told: saving it failed.`
    if (aToDo) return `${who} gets it on its next start.`
    const asked = name ?? 'the conversation that asked'
    return this.host.startsOnceItsServerIsBack(asker)
      ? anAnswerKeptForItsServer(asked)
      : anAnswerKeptForItsStart(asked, whyItWasNotDelivered(error))
  }

  private prepareMoveOffer(
    session: HostedSession,
    moveTo: string,
    moveExcerpt?: string,
  ):
    | {
        ok: true
        move: Extract<RecordedMoveOffer, readonly unknown[]>
        inheritedFiles: SendReceipt['attachments']
      }
    | { ok: false; refusal: ReturnType<typeof refuseQuestion> } {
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
    const event = original.message.event
    const previous = event.movedFrom?.personRequest
    const excerpt =
      moveExcerpt === undefined
        ? undefined
        : exactMoveExcerpt(previous?.text ?? event.text, moveExcerpt)
    if (moveExcerpt !== undefined && excerpt === undefined)
      return { ok: false, refusal: refuseQuestion('move-excerpt-not-in-source') }
    const target = { destination, destinationName: this.host.nameByItsWork(destination) }
    const sourceTurnId = original.id
    if (previousMoveDecision(this.deps.store, session.id, { ...target, sourceTurnId }) !== null) {
      return { ok: false, refusal: refuseQuestion('move-offer-not-available') }
    }
    const originalPaths =
      excerpt === undefined ? (event.attachments ?? []).map(({ path }) => path) : []
    return {
      ok: true,
      move: [
        {
          ...target,
          sourceTurnId,
          ...(excerpt === undefined
            ? {
                originalFiles: Array.from(new Set(originalPaths), (path) => ({ path })),
                ...(previous === undefined ? {} : { wholePassage: previous.text }),
              }
            : { excerpt }),
        },
      ],
      inheritedFiles: excerpt === undefined ? (previous?.files ?? []) : [],
    }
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
      moveExcerpt?: string
      piece: string | null
      question: string
      resources?: readonly string[]
      options: readonly string[]
      who: QuestionRecipient
      agent: string | null
      /** It asks a person to do something, with these files kept for its piece (`request_action`). */
      action?: ActionAsked
      actionOverflowSaid?: string
    },
    by: Caller,
  ): Promise<AskOutcome> {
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
    let move: Extract<RecordedMoveOffer, readonly unknown[]> | undefined
    let inheritedFiles: SendReceipt['attachments'] = []
    if (input.moveTo !== undefined) {
      if (input.who !== 'a-person' || input.agent !== null)
        return { ok: false, refusal: refuseQuestion('move-offer-not-available') }
      const prepared = this.prepareMoveOffer(opened, input.moveTo, input.moveExcerpt)
      if (!prepared.ok) return prepared
      move = prepared.move
      inheritedFiles = prepared.inheritedFiles
    }
    let resources = input.resources ?? []
    if (move !== undefined) {
      const originalFiles = move[0].originalFiles
      const paths = new Set(originalFiles?.map(({ path }) => path))
      resources = resources.filter((resource) => {
        const resolved = resolveResource(opened.cwd, resource)
        const path = resolved.ok ? resolved.realPath : resource
        if (paths.has(path)) return false
        paths.add(path)
        return true
      })
    }
    const files = await this.host.prepareFilesForSend(speaking, resources, piece?.piece)
    if (!files.ok) return { ok: false, refusal: files.refusal, resourceFailure: true }
    const prepared: PreparedSendText =
      input.action === undefined && move === undefined
        ? await this.host.prepareTextForSend(speaking, 'question', input.question, piece?.piece)
        : { ok: true, text: input.question }
    if (!prepared.ok) return { ok: false, refusal: prepared.refusal, resourceFailure: true }
    const overflowOptions =
      move === undefined &&
      input.options.reduce((total, option) => total + option.length, 0) > INLINE_TEXT_CHARS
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
    const questionFiles = [
      ...inheritedFiles,
      ...files.files,
      ...(prepared.overflow === undefined ? [] : [sendOverflowAttachment(prepared.overflow)]),
      ...optionFiles,
    ]
    const attachments =
      move === undefined ? questionFiles : distinctMoveFiles(this.deps.store, questionFiles)
    const prompt =
      (prepared.preview ?? prepared.text) +
      (optionFiles.length === 0 ? '' : '\n\nRead the full choices before answering.')
    const session = this.host.slots().get(speaking)?.session ?? null
    if (session === null) {
      return { ok: false, refusal: noPieceToAskAbout(input.piece ?? '', []) }
    }
    const requestId = newAskedQuestionId()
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
    return {
      ok: true,
      question: requestId,
      went,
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
