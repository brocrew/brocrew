import type { QuestionsItRaises } from './questions-a-conversation-raises'
import { ProviderAnswers } from './provider-answers'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { MovedRequests } from '../../database/moved-requests'
import type { StateLedger, WorkOutOf } from '../work-records'
import {
  mayAnswerAsAHuman,
  aPersonTypedIt,
  aPersonIsAsking,
  theSurfaceAsking,
  whoDidIt,
  sessionSpeakingAs,
  type RuntimeEventSink,
  type Caller,
} from '../conversation-caller'
import { deletedLink, parseLinkTarget, unavailableLink } from '../../../shared/link-resolution'
import { LINK_TITLE_CHARS } from '../../../shared/links'
import {
  moveOfferDecisions,
  recordMovedRequest,
  rejectOpenMoveOffersForTurn,
} from '../move-request'
import { originalMoveRequest, previousMoveDecision } from '../../database/sqlite/ledger/move-reads'
import { DO_IT_HERE, MOVE_WORDS } from '../../../shared/move-request'
import type {
  MoveOffer,
  MoveRequestAck,
  DecideMoveRequestInput,
} from '../../../shared/move-contracts'
import type { PermissionDecision, UserInputResponse } from '@brobot2/runtime'
import { type ArchivedConversations } from '../../archived-file'
import { recheckHandedPaths } from '../handed-path'
import type { RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import { agentIdentityRowId } from '../../../shared/identity'
import { type ReadLinkAnswer } from '../link-answers'
import { pieceNumbersOf, type WorkThatNamesIt } from '../../../shared/piece-called'
import {
  type AnswerAck,
  type ProviderAnswerAck,
  type ResumedSession,
  type RuntimeEventMessage,
} from '../../../shared/runtime-ipc'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { StateWork } from '../../../shared/task-contracts'
import { rowsUnreadOnce } from '../../../shared/rows-unread'
import type { WaitingMessage } from '../../db/session-store'
import type { RowsUnread } from '../../../shared/rows-unread'
import { THE_PERSON_AT_A_WINDOW, type TurnOrigin } from '../turn-origin'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import { REQUEST_IS_OPEN, aPersonsSince } from '../../../shared/questions'
import type { RequestState } from '../../../shared/question-contracts'
import { A_PERSONS_ANSWER_TO_AN_ENDED_QUESTION } from '../../../shared/persons-questions-read'
import {
  admitAnswer,
  NOT_A_PERSONS_TO_ANSWER_HERE,
  NO_SUCH_QUESTION_TO_ANSWER,
} from '../question-rails'
import type { QueuedMessage } from '../queued-message'
import { agentStateWords } from '../../../shared/agent-state'
import type { AgentState } from '../../../shared/agent-state-contracts'
import {
  type WhatTheGateDecided,
  type WhatTheGateIsAsked,
  theSenderItsAuthorshipNames,
  whoseConversationIs,
  nameTheConversation,
} from './whose-words'
import { type OwedBy, type IntoItsLedger, aQuestionKey } from './deliveries'
import { type CardReads } from './answer-reads'
import { type HostedSession } from './hosted-session'
import { type SetAsideFor } from './reopens'
import { type SessionSlot, type TheWordsOfAQuestion } from './session-slot'
import { FinalizeAndArchive } from './finalize-and-archive'

type MovesAndAnswersDeps = Pick<RuntimeHostDeps, 'store'>

/** What MovesAndAnswers reaches in RuntimeHost, each read only when called. */
interface MovesAndAnswersHost {
  aPersonsWindowTakesIt(sessionId: string, window: RuntimeEventSink | null): ResumedSession | null
  appendInTheTransaction(conversation: string, event: IntoItsLedger): () => void
  assertCanTakeTurn(
    session: HostedSession,
    verb: 'send' | 'queue',
    content: WhatTheGateIsAsked,
  ): Promise<WhatTheGateDecided>
  deliverAnswer(
    ...answered: Parameters<QuestionsItRaises['deliverAnswer']>
  ): ReturnType<QuestionsItRaises['deliverAnswer']>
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
  emitOurs(session: HostedSession, message: RuntimeEventMessage): void
  flushQueued(session: HostedSession): void
  itStoppedUnder(session: HostedSession): boolean
  nameByItsWork(conversation: string): string
  originOf(by: Caller): TurnOrigin | null
  publishArchiveRestoration(archived: readonly string[]): void
  publishStateIfChanged(session: HostedSession): void
  requireToMessage(sessionId: string, by: Caller, messageAct?: string): HostedSession
  runsNow(sessionId: string): boolean
  settleBeforeUse(owner: string): Promise<void>
  showTheWindowsLookingAt(sessionId: string, message: RuntimeEventMessage): void
  showWhatIsDown(entry: RuntimeEventMessage, show: () => void): void
  stateOf(
    sessionId: string,
    reads: CardReads,
    unread: RowsUnread,
    ledger?: StateLedger,
    workOut?: WorkOutOf<StateWork>,
    owedBy?: OwedBy,
  ): AgentState
  theOneInItsPlace(sessionId: string): string
  theWordsOf(
    ...asked: Parameters<QuestionsItRaises['theWordsOf']>
  ): ReturnType<QuestionsItRaises['theWordsOf']>
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  whatToCallTheConversation(conversation: string): string
  workThatNames(conversation: string, unread?: RowsUnread): WorkThatNamesIt | null
  writeRecord<T>(sessionId: string, table: string, write: () => T): T
  answeredInThisRun(): Map<string, 'answered' | 'rejected'>
  archived(): ArchivedConversations
  finalizeAndArchive(): FinalizeAndArchive
  movedRequests(): MovedRequests
  now(): () => number
  offersClosedWithTheReply(): WeakMap<object, Caller>
  profileOf(): (conversation: string) => string | null
  providerAnswers(): ProviderAnswers
  settingAside(): Map<string, SetAsideFor>
  slots(): Map<string, SessionSlot>
  startupRepairs(): Set<string>
}

/**
 * The moves and answers a person gives: deciding a move request, answering a permission or a
 * question, reading a link, and rebuilding a held message from its row.
 */
export class MovesAndAnswers {
  constructor(
    private readonly readDeps: () => MovesAndAnswersDeps,
    private readonly host: MovesAndAnswersHost,
  ) {}

  private get deps(): MovesAndAnswersDeps {
    return this.readDeps()
  }

  private get answeredInThisRun(): Map<string, 'answered' | 'rejected'> {
    return this.host.answeredInThisRun()
  }

  private get archived(): ArchivedConversations {
    return this.host.archived()
  }

  private get finalizeAndArchive(): FinalizeAndArchive {
    return this.host.finalizeAndArchive()
  }

  private get movedRequests(): MovedRequests {
    return this.host.movedRequests()
  }

  private get now(): () => number {
    return this.host.now()
  }

  private get offersClosedWithTheReply(): WeakMap<object, Caller> {
    return this.host.offersClosedWithTheReply()
  }

  private get profileOf(): (conversation: string) => string | null {
    return this.host.profileOf()
  }

  private get providerAnswers(): ProviderAnswers {
    return this.host.providerAnswers()
  }

  private get settingAside(): Map<string, SetAsideFor> {
    return this.host.settingAside()
  }

  private get slots(): Map<string, SessionSlot> {
    return this.host.slots()
  }

  private get startupRepairs(): Set<string> {
    return this.host.startupRepairs()
  }

  /**
   * ⚑ **How the question a notice asks stopped waiting, or `null` — it still waits** — off its
   * asker's ledger, or off this run's answer whose row is not down yet ({@link answeredInThisRun}).
   */
  howItsQuestionEnded(asker: string, requestId: string): Exclude<RequestState, 'open'> | null {
    const answered = this.answeredInThisRun.get(aQuestionKey(asker, requestId))
    if (answered !== undefined) return answered
    const request = [...this.deps.store.routedRequestsOf(asker)]
      .reverse()
      .find((one) => one.requestId === requestId)
    // ⛔ Asked of {@link REQUEST_IS_OPEN}, the one table; `open` is named so the type narrows.
    if (request === undefined || REQUEST_IS_OPEN[request.state] || request.state === 'open') {
      return null
    }
    return request.state
  }

  /**
   * ⚑ **D-017 · R3** — a held message rebuilt from its open row, for the mailbox. ⚑ **D-016 · a held
   * brief or new brief keeps its piece**, read off its own row ({@link WaitingMessage.piece}) — so
   * the turn it becomes names the piece, and its sender line says whose brief it is. ⚑ **Commit 6 ·
   * and other words keep the piece they drive** ({@link WaitingMessage.drives}).
   */
  rebuiltFromItsRow(row: WaitingMessage): QueuedMessage {
    const origin = theSenderItsAuthorshipNames(
      row.authorship,
      row.piece !== undefined,
      (caller) => this.slots.get(caller)?.ownerIsAPerson ?? false,
    )
    return {
      id: row.messageId,
      kind: row.kind,
      text: row.text,
      since: row.at,
      attachments: row.attachments,
      authorship: row.authorship,
      ...(row.piece === undefined ? {} : { piece: row.piece }),
      ...(row.label === undefined ? {} : { label: row.label }),
      ...(row.rebrief === undefined ? {} : { rebrief: row.rebrief }),
      ...(row.drives === undefined ? {} : { drives: row.drives }),
      // ⚑ **F088 · and the piece they name**, so its sender line still says which.
      ...(row.about === undefined ? {} : { about: row.about }),
      ...(row.retryAfterUsageRefusal === undefined
        ? {}
        : { retryAfterUsageRefusal: row.retryAfterUsageRefusal }),
      ...(row.providerFailureHolder === undefined
        ? {}
        : { providerFailureHolder: row.providerFailureHolder }),
      ...(row.asks === undefined ? {} : { asks: row.asks }),
      ...(row.unansweredQuestion === undefined
        ? {}
        : { unansweredQuestion: row.unansweredQuestion }),
      ...(row.messageAct === undefined ? {} : { messageAct: row.messageAct }),
      ...(origin === null ? {} : { origin }),
    }
  }

  /** Wait until the handle can take input, or let the caller send through a reopen. */
  async waitForIdle(session: HostedSession): Promise<void> {
    while (session.handle.status() !== 'idle' && !this.host.itStoppedUnder(session)) {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  }

  respondPermission(
    sessionId: string,
    requestId: string,
    decision: PermissionDecision,
    by: Caller,
  ): Promise<ProviderAnswerAck> {
    return this.providerAnswers.respondPermission(sessionId, requestId, decision, by)
  }

  readLink(parsed: NonNullable<ReturnType<typeof parseLinkTarget>>): ReadLinkAnswer {
    try {
      if (parsed.kind === 'agent') {
        const identity = this.deps.store.agentIdentityNameById(parsed.id)
        if (identity === null) return { answer: deletedLink('agent') }
        return {
          answer: {
            state: 'available',
            kind: 'agent',
            title: Array.from(identity.displayName ?? identity.slug)
              .slice(0, LINK_TITLE_CHARS)
              .join(''),
            status: null,
            opens: { identityId: identity.id },
          },
        }
      }
      if (parsed.kind === 'piece' && 'label' in parsed && pieceNumbersOf(parsed.label) === null)
        return { answer: unavailableLink('piece') }
      const piece =
        parsed.kind === 'piece'
          ? 'label' in parsed
            ? this.deps.store.workByLabel(parsed.label)
            : this.deps.store.workById(parsed.id)
          : null
      if (parsed.kind === 'piece' && piece === null) return { answer: deletedLink('piece') }
      const sessionId = parsed.kind === 'conversation' ? parsed.id : piece!.owner
      if (this.settingAside.has(sessionId)) return { answer: unavailableLink(parsed.kind) }
      if (this.deps.store.recordedOne(sessionId) === null)
        return {
          answer:
            parsed.kind === 'conversation'
              ? deletedLink(parsed.kind)
              : unavailableLink(parsed.kind),
        }
      const names = new Map<string, string>()
      const nameOf = (conversation: string): string => {
        const held = names.get(conversation)
        if (held !== undefined) return held
        const profile = this.profileOf(conversation)
        const identity =
          profile === null
            ? null
            : this.deps.store.agentIdentityNameById(agentIdentityRowId(profile))
        const name = nameTheConversation(
          whoseConversationIs(profile, identity === null ? [] : [identity]),
        )
        names.set(conversation, name)
        return name
      }
      const unread = rowsUnreadOnce()
      // A store that can't read the asks answers unavailable, as any other failed read here does.
      const asks = this.deps.store.instructionAsksWaitingIn(sessionId, rowsUnreadOnce())
      if (asks === null) throw new Error('instruction asks unavailable')
      const state = this.host.stateOf(
        sessionId,
        {
          roster: [],
          nameOf,
          askingForRules: new Set(asks.map((one) => one.conversation)),
          // Read here for this conversation alone, not from the replay.
          asksUnread: 0,
        },
        unread,
      )
      const named = this.host.workThatNames(sessionId, unread)
      if (unread.count !== 0 || unread.ledgersSkipped !== 0)
        return { answer: unavailableLink(parsed.kind), cacheable: false }
      return {
        answer: {
          state: this.archived.has(sessionId) ? 'archived' : 'available',
          kind: parsed.kind,
          title: Array.from(named?.title ?? nameOf(sessionId))
            .slice(0, LINK_TITLE_CHARS)
            .join(''),
          status: agentStateWords(state),
          opens: { sessionId },
        },
        state,
      }
    } catch {
      return { answer: unavailableLink(parsed.kind), cacheable: false }
    }
  }

  moveDestinationAvailable(sessionId: string): boolean {
    return (
      this.deps.store.recordedOne(sessionId) !== null &&
      !this.settingAside.has(sessionId) &&
      this.host.theOneInItsPlace(sessionId) === sessionId
    )
  }

  closeOffersForRecordedHandoff(session: HostedSession, handoff?: object): void {
    if (handoff === undefined) return
    const closing = this.offersClosedWithTheReply.get(handoff)
    this.offersClosedWithTheReply.delete(handoff)
    if (closing !== undefined) this.closeMoveOffersForReply(session, closing)
  }

  closeMoveOffersForReply(session: HostedSession, by: Caller): void {
    if (!aPersonIsAsking(by) || sessionSpeakingAs(by) !== null) return
    const source = session.id
    const offer = this.deps.store.latestMoveOffer?.(source)?.move
    if (offer !== undefined) {
      const show = this.host.writeRecord(source, 'events', () =>
        rejectOpenMoveOffersForTurn(this.deps.store, source, offer, whoDidIt(by)).map((event) =>
          this.host.appendInTheTransaction(source, event),
        ),
      )
      for (const row of show) row()
      if (show.length > 0) this.host.theWorldMoved('work')
    }
  }

  forgetTheMoveHandoff(session: HostedSession, by: Caller): void {
    if (!aPersonIsAsking(by) || sessionSpeakingAs(by) !== null) return
    // A late provider return cannot make the request eligible again after a queued reply.
    session.moveRequestHandoff = null
    session.moveRequestRowPending = false
    session.moveRequestTurn = null
  }

  async decideMoveRequest(input: DecideMoveRequestInput, by: Caller): Promise<MoveRequestAck> {
    if (!aPersonIsAsking(by) || sessionSpeakingAs(by) !== null)
      return { outcome: 'refused', reason: MOVE_WORDS.personOnly }
    const sourceRecord = this.deps.store.recordedOne(input.sessionId)
    if (sourceRecord === null || sourceRecord.restoredFromBundle || sourceRecord.foundInUserHome)
      return { outcome: 'refused', reason: MOVE_WORDS.noOriginal }
    if (this.startupRepairs.has(input.sessionId)) await this.host.settleBeforeUse(input.sessionId)
    const asked = this.host.theWordsOf(input.sessionId, input.requestId)
    if (asked?.move === undefined) return { outcome: 'refused', reason: MOVE_WORDS.ended }
    const request = this.deps.store
      .routedRequestsOf(input.sessionId)
      .find((one) => one.requestId === input.requestId)
    if (request === undefined || aPersonsSince(request) === null)
      return { outcome: 'refused', reason: MOVE_WORDS.personOnly }
    const previous = previousMoveDecision(this.deps.store, input.sessionId, asked.move)
    if (previous !== null) return previous
    if (!REQUEST_IS_OPEN[request.state]) return { outcome: 'refused', reason: MOVE_WORDS.ended }
    const replying = this.slots.get(input.sessionId)?.session?.moveRequestHandoff
    if (replying != null && this.offersClosedWithTheReply.has(replying))
      return { outcome: 'refused', reason: MOVE_WORDS.ended }
    if (input.decision === 'here') {
      const response = await this.respondUserInput(
        input.sessionId,
        input.requestId,
        { kind: 'answer', answers: { answer: DO_IT_HERE } },
        by,
      )
      if (response.outcome === 'taken') return { outcome: 'here' }
      return (
        previousMoveDecision(this.deps.store, input.sessionId, asked.move) ?? {
          outcome: 'refused',
          reason: 'reason' in response ? response.reason : MOVE_WORDS.ended,
        }
      )
    }
    if (input.decision !== 'move') return { outcome: 'refused', reason: MOVE_WORDS.ended }
    const offer = asked.move
    if (offer.destination === input.sessionId)
      return { outcome: 'refused', reason: MOVE_WORDS.hereAlready }
    if (!this.moveDestinationAvailable(offer.destination))
      return { outcome: 'refused', reason: MOVE_WORDS.unavailable }
    const original = originalMoveRequest(
      this.deps.store,
      input.sessionId,
      offer.sourceTurnId ?? offer.sourceOrdinal,
    )
    if (original === null) return { outcome: 'refused', reason: MOVE_WORDS.noOriginal }
    if (this.host.runsNow(offer.destination)) {
      try {
        this.host.aPersonsWindowTakesIt(offer.destination, theSurfaceAsking(by))
        const targetSession = this.host.requireToMessage(offer.destination, by)
        await this.host.assertCanTakeTurn(targetSession, 'queue', {
          text: original.event.text,
          attached: original.event.attachments?.length ?? 0,
          from: this.host.originOf(by),
        })
      } catch (error) {
        return { outcome: 'refused', reason: errorMessage(error) }
      }
    }
    if (this.startupRepairs.has(offer.destination))
      await this.host.settleBeforeUse(offer.destination)
    const target = this.deps.store.recordedOne(offer.destination)
    if (target === null) return { outcome: 'refused', reason: MOVE_WORDS.unavailable }
    const handed = await recheckHandedPaths(original.event.attachments ?? [], target.cwd)
    if ('refusal' in handed) return { outcome: 'refused', reason: handed.refusal }
    if (!this.moveDestinationAvailable(offer.destination))
      return { outcome: 'refused', reason: MOVE_WORDS.unavailable }
    if (this.host.runsNow(offer.destination)) {
      try {
        this.host.requireToMessage(offer.destination, by)
      } catch (error) {
        return { outcome: 'refused', reason: errorMessage(error) }
      }
    }
    let recorded: Awaited<ReturnType<typeof recordMovedRequest>>
    try {
      const unread = rowsUnreadOnce()
      const named = this.host.workThatNames(offer.destination, unread)
      if (unread.count !== 0 || unread.ledgersSkipped !== 0) throw new Error(MOVE_WORDS.notRecorded)
      const sourceName = this.host.nameByItsWork(input.sessionId)
      const at = this.now()
      const forNextStart = !this.host.runsNow(offer.destination)
      const destinationName = named?.title ?? this.host.whatToCallTheConversation(offer.destination)
      const archivedAt = this.archived.archivedAt(offer.destination)
      recorded = await recordMovedRequest(
        this.deps.store,
        input.sessionId,
        input.requestId,
        offer,
        sourceName,
        handed.paths,
        whoDidIt(by),
        at,
        {
          forNextStart,
          destinationTitle: destinationName,
          archived: this.archived,
          commands: this.movedRequests,
          leavingTheArchive:
            archivedAt === null
              ? []
              : this.finalizeAndArchive.archivedWaitStatuses(offer.destination, archivedAt, at),
          // As the rows commit: each running conversation's counter moves past its rows, and they
          // are shown.
          onRecorded: (entries) => {
            for (const entry of entries) {
              const session = this.slots.get(entry.sessionId)?.session
              if (session != null) session.ordinal = Math.max(session.ordinal, entry.ordinal + 1)
              // A stopped source or destination is drawn from these rows too.
              this.host.showWhatIsDown(entry, () => {
                if (session != null) this.host.emitOurs(session, entry)
                else this.host.showTheWindowsLookingAt(entry.sessionId, entry)
              })
            }
          },
        },
      )
    } catch {
      return { outcome: 'refused', reason: MOVE_WORDS.notRecorded }
    }
    if (recorded.removedFromTheArchive) this.host.publishArchiveRestoration([offer.destination])
    if (recorded.queued !== null) {
      const queued = recorded.queued
      // Delivered as it was recorded: words kept for the next start start it, even while a stopping
      // conversation still holds its slot.
      const session =
        queued.forItsNextStart === true ? null : this.slots.get(offer.destination)?.session
      if (session != null) {
        if (!session.mailbox.some((one) => one.id === queued.messageId))
          session.mailbox.push({
            id: queued.messageId!,
            kind: 'work',
            text: queued.text,
            attachments: queued.attachments ?? [],
            since: this.now(),
            authorship: { movedFrom: queued.movedFrom },
            origin: THE_PERSON_AT_A_WINDOW,
          })
        this.host.publishStateIfChanged(session)
        this.host.flushQueued(session)
      } else {
        void this.host
          .deliverWhenItRuns(
            offer.destination,
            original.event.text,
            by,
            handed.paths,
            null,
            async (to) => {
              if (to !== offer.destination) throw new Error(MOVE_WORDS.unavailable)
              const running = this.slots.get(to)?.session
              if (running != null) this.host.flushQueued(running)
            },
          )
          .catch((error: unknown) =>
            console.warn(`A moved request is waiting to send: ${errorMessage(error)}`),
          )
      }
    }
    this.host.theWorldMoved('work')
    return recorded.decision
  }

  respondUserInput(
    sessionId: string,
    requestId: string,
    response: UserInputResponse,
    by: Caller,
  ): Promise<ProviderAnswerAck> {
    return this.providerAnswers.respondUserInput(sessionId, requestId, response, by)
  }

  /**
   * ⚑ **D-017 · R6 — a person answers a question this app asked**, whatever state its asker is in.
   *
   * ⚑ **Authorised by who it is for, never by who owns the asker**: a question asked of a person or
   * passed up to one (or escalated) is any person's to answer ({@link aPersonsSince}); one asked of
   * another conversation is answered here only in the window that holds the asker, as its card is.
   * ⚑ **Admitted by the ledger** ({@link admitAnswer}): one already answered or taken back is
   * refused in this app's own words ({@link A_PERSONS_ANSWER_TO_AN_ENDED_QUESTION}), never the
   * provider's — ⚑ and one answered in this run whose decision has not landed yet is refused the
   * same way ({@link answeredInThisRun}). ⚑ **Then the decision is written into the asker's ledger,
   * which closes it, and the answer is delivered** ({@link deliverAnswer}) — held in that ledger
   * first when the asker is not running, and the asker started, owned by this window (R5).
   * ⚑ `taken` carries a `reason` when that start did not happen: the answer is kept for the next.
   */
  async aPersonAnswersAQuestionThisAppAsked(
    askedBy: string,
    requestId: string,
    asked: TheWordsOfAQuestion,
    response: UserInputResponse,
    by: Caller,
  ): Promise<AnswerAck> {
    if (asked.move !== undefined) response = { kind: 'answer', answers: { answer: DO_IT_HERE } }
    const request = [...this.deps.store.routedRequestsOf(askedBy)]
      .reverse()
      .find((one) => one.requestId === requestId)
    if (request === undefined) {
      return { outcome: 'refused', reason: NO_SUCH_QUESTION_TO_ANSWER, stillOpen: false }
    }
    const slot = this.slots.get(askedBy)
    const aPersons = aPersonsSince(request) !== null
    const inTheirWindow =
      slot !== undefined &&
      ((aPersonTypedIt(by) && (by as RuntimeEventSink).aPersonIsBehindIt === true) ||
        mayAnswerAsAHuman(slot, by))
    if (!aPersonIsAsking(by) || (!aPersons && !inTheirWindow)) {
      return {
        outcome: 'refused',
        reason: NOT_A_PERSONS_TO_ANSWER_HERE,
        stillOpen: REQUEST_IS_OPEN[request.state],
      }
    }
    const answeredAlready = this.answeredInThisRun.get(aQuestionKey(askedBy, requestId))
    if (answeredAlready !== undefined) {
      return {
        outcome: 'refused',
        reason: A_PERSONS_ANSWER_TO_AN_ENDED_QUESTION[answeredAlready],
        stillOpen: false,
      }
    }
    if (admitAnswer(request) !== null) {
      return {
        outcome: 'refused',
        reason:
          request.state === 'open'
            ? NO_SUCH_QUESTION_TO_ANSWER
            : A_PERSONS_ANSWER_TO_AN_ENDED_QUESTION[request.state],
        stillOpen: false,
      }
    }
    const parts = new Set(response.kind === 'answer' ? Object.keys(response.answers) : asked.parts)
    const missing = asked.parts.filter((part) => !parts.has(part))
    if (response.kind === 'answer' && missing.length > 0) {
      // ⚑ **`stillOpen: true`** — nothing was written and the same question is still waiting.
      return {
        outcome: 'refused',
        reason: `no answer was given for ${missing.join(', ')}`,
        stillOpen: true,
      }
    }
    const decided = await this.decideAQuestionThisAppAsked(
      askedBy,
      requestId,
      response.kind === 'answer' ? 'answered' : 'rejected',
      // 🔴 **477** — the escalation chain's last step, and now the ledger says a person took it.
      by,
      asked.move,
    )
    if (!decided) {
      return { outcome: 'refused', reason: MOVE_WORDS.ended, stillOpen: false }
    }
    // 🔴 **619 · a STRING is one answer, never its characters** — `UserInputResponse.answers` is
    // `Record<string, string | string[]>`, and a single-select card sends the string.
    const said =
      response.kind === 'answer'
        ? Object.entries(response.answers).map(([part, answer]) => ({
            part,
            answer: typeof answer === 'string' ? [answer] : [...answer],
          }))
        : null
    // ⚑ **`null` for the answerer is a PERSON** — see {@link answerText}. ⚑ **D-017 · R1** — held
    // in the asker's ledger in this same stretch when it is not running, then delivered.
    // ⛔ **It asks no stop of the asker's running turn**, where an agent's answer does by default:
    // every press of a person's says what it does before it is pressed, and the card's Send says
    // nothing of a stop — while Stop, beside it in the same window, asks one in its own words.
    const delivered = this.host.deliverAnswer(
      asked,
      requestId,
      null,
      said,
      null,
      theSurfaceAsking(by),
    )
    this.host.theWorldMoved('work')
    const { kept } = await delivered
    return kept === null ? { outcome: 'taken' } : { outcome: 'taken', reason: kept }
  }

  /**
   * ⚑ **D-017 · R6 — the decision on a question this app asked, written into its asker's ledger**
   * whatever state the asker is in — and remembered until the row is down
   * ({@link answeredInThisRun}), so a second answer meets it however soon it comes.
   */
  async decideAQuestionThisAppAsked(
    askedBy: string,
    requestId: string,
    outcome: 'answered' | 'rejected',
    by: Caller,
    move?: MoveOffer,
  ): Promise<boolean> {
    const key = aQuestionKey(askedBy, requestId)
    this.answeredInThisRun.set(key, outcome)
    try {
      const slot = this.slots.get(askedBy)
      // The asker's start holds its next ordinal; the decision waits for it to arrive (card 197).
      if (slot !== undefined && slot.session === null) await slot.arrived
      const actor = whoDidIt(by)
      const shows = this.host.writeRecord(askedBy, 'events', () => {
        if (move !== undefined) {
          if (previousMoveDecision(this.deps.store, askedBy, move) !== null) return null
          return moveOfferDecisions(this.deps.store, askedBy, requestId, move, actor).map((event) =>
            this.host.appendInTheTransaction(askedBy, event),
          )
        }
        return [
          this.host.appendInTheTransaction(askedBy, {
            type: 'user_decision',
            requestId,
            outcome,
            by: actor,
          }),
        ]
      })
      if (shows === null) return false
      for (const show of shows) show()
      return true
    } finally {
      this.answeredInThisRun.delete(key)
    }
  }
}
