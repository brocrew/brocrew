import type { QuestionsItRaises } from './questions-a-conversation-raises'
import { ProviderAnswers } from './provider-answers'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { RuntimeHostDeps } from '../host-dependencies'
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
import {
  deletedLink,
  noOwnerLink,
  parseLinkTarget,
  unavailableLink,
} from '../../../shared/link-resolution'
import { LINK_TITLE_CHARS } from '../../../shared/links'
import {
  moveHandoverText,
  moveOfferDecisions,
  recordMovedRequest,
  rejectOpenMoveOffersForTurn,
} from '../move-request'
import { type MovedRequests, originalMoveRequest, previousMoveDecision } from '../../database/index'
import { oncePerAnswer, type WaitingMessage } from '../../db/session-store'
import { DO_IT_HERE, MOVE_WORDS } from '../../../shared/move-request'
import type {
  MoveOffer,
  MoveRequestAck,
  DecideMoveRequestInput,
} from '../../../shared/move-contracts'
import type { UserInputResponse } from '@brobot2/runtime'
import { type ArchivedConversations } from '../../archived-file'
import { recheckHandedPaths } from '../handed-path'
import type { RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import { agentIdentityRowId } from '../../../shared/identity'
import { type ReadLinkAnswer } from '../link-answers'
import { LinkStateReads } from '../link-state'
import { pieceNumbersOf, type WorkThatNamesIt } from '../../../shared/piece-called'
import {
  type AnswerAck,
  type ResumedSession,
  type RuntimeEventMessage,
} from '../../../shared/runtime-ipc'
import type { AgentState } from '../../../shared/agent-state-contracts'
import { rowsUnreadOnce } from '../../../shared/rows-unread'
import type { RowsUnread } from '../../../shared/rows-unread'
import { THE_PERSON_AT_A_WINDOW, type TurnOrigin } from '../turn-origin'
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
import {
  theSenderItsAuthorshipNames,
  whoseConversationIs,
  nameTheConversation,
} from './whose-words'
import { type IntoItsLedger, aQuestionKey } from './deliveries'
import { type HostedSession } from './hosted-session'
import { type SetAsideFor } from './reopens'
import { type SessionSlot, type TheWordsOfAQuestion } from './session-slot'
import { FinalizeAndArchive } from './finalize-and-archive'
import type { DeliveryAndWindow } from './delivery-and-window'
import type { TurnGate } from './turn-gate'
import type { WorkCardReads } from './work-card-reads'

type MovesAndAnswersDeps = Pick<RuntimeHostDeps, 'store'>

/** What MovesAndAnswers reaches in RuntimeHost, each read only when called. */
interface MovesAndAnswersHost {
  aPersonsWindowTakesIt(sessionId: string, window: RuntimeEventSink | null): ResumedSession | null
  appendInTheTransaction(conversation: string, event: IntoItsLedger): () => void
  assertCanTakeTurn: TurnGate['assertCanTakeTurn']
  noPickIsOnItsWay(sessionId: string): Promise<void>
  deliverAnswer(
    ...answered: Parameters<QuestionsItRaises['deliverAnswer']>
  ): ReturnType<QuestionsItRaises['deliverAnswer']>
  deliverWhenItRuns: DeliveryAndWindow['deliverWhenItRuns']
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
  prepareLink<T>(
    sessionId: string,
    finish: (prepared?: LinkStateReads) => T,
    unavailable: () => T,
  ): T | Promise<T>
  oneLinkOwedRead(prepared: LinkStateReads): NonNullable<Parameters<WorkCardReads['stateOf']>[5]>
  stateOf: WorkCardReads['stateOf']
  stateAsRead: WorkCardReads['stateAsRead']
  theOneInItsPlace(sessionId: string): string
  theWordsOf(
    ...asked: Parameters<QuestionsItRaises['theWordsOf']>
  ): ReturnType<QuestionsItRaises['theWordsOf']>
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  whatToCallTheConversation(conversation: string): string
  workThatNames(
    conversation: string,
    unread?: RowsUnread,
    prepared?: () => WorkThatNamesIt | null,
  ): WorkThatNamesIt | null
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

  howItsQuestionEnded(asker: string, requestId: string): Exclude<RequestState, 'open'> | null {
    const answered = this.host.answeredInThisRun().get(aQuestionKey(asker, requestId))
    if (answered !== undefined) return answered
    const request = [...this.deps.store.routedRequestsOf(asker)]
      .reverse()
      .find((one) => one.requestId === requestId)
    if (request === undefined || REQUEST_IS_OPEN[request.state] || request.state === 'open') {
      return null
    }
    return request.state
  }

  rebuiltFromItsRow(row: WaitingMessage): QueuedMessage {
    const origin = theSenderItsAuthorshipNames(
      row.authorship,
      row.piece !== undefined,
      (caller) => this.host.slots().get(caller)?.ownerIsAPerson ?? false,
    )
    return {
      id: row.messageId,
      ...(row.sendInProgress === undefined ? {} : { sendInProgress: row.sendInProgress }),
      kind: row.kind,
      text: row.text,
      since: row.at,
      attachments: row.attachments,
      authorship: row.authorship,
      ...(row.piece === undefined ? {} : { piece: row.piece }),
      ...(row.label === undefined ? {} : { label: row.label }),
      ...(row.rebrief === undefined ? {} : { rebrief: row.rebrief }),
      ...(row.drives === undefined ? {} : { drives: row.drives }),
      ...(row.about === undefined ? {} : { about: row.about }),
      ...(row.retryAfterUsageRefusal === undefined
        ? {}
        : { retryAfterUsageRefusal: row.retryAfterUsageRefusal }),
      ...(row.pressed === undefined ? {} : { pressed: row.pressed }),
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

  /** Wait for the turn to stop, or let the press return with its words held after a disconnect. */
  async waitForIdle(session: HostedSession): Promise<void> {
    while (
      session.liveness.current.state !== 'disconnected' &&
      session.handle.status() !== 'idle' &&
      !this.host.itStoppedUnder(session)
    ) {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  }

  /** The agent's name of each conversation asked, read one by one instead of the whole roster. */
  private namesOneByOne(): (conversation: string) => string {
    return oncePerAnswer((conversation) => {
      const profile = this.host.profileOf()(conversation)
      const identity =
        profile === null ? null : this.deps.store.agentIdentityNameById(agentIdentityRowId(profile))
      return nameTheConversation(whoseConversationIs(profile, identity === null ? [] : [identity]))
    })
  }

  private whatItsStateIsReadFrom(
    sessionId: string,
    nameOf: (conversation: string) => string,
    unread: RowsUnread,
    prepared: LinkStateReads | undefined,
  ): Parameters<WorkCardReads['stateOf']> {
    // Asks that can't be read fail the read, as any other failed read here does.
    const asking =
      prepared === undefined
        ? this.deps.store
            .instructionAsksWaitingIn(sessionId, rowsUnreadOnce())
            ?.map((one) => one.conversation)
        : prepared.snapshot.asking
    if (asking == null) throw new Error('instruction asks unavailable')
    return [
      sessionId,
      {
        roster: [],
        nameOf,
        askingForRules: new Set(asking),
        // Read here for this conversation alone, not from the replay.
        asksUnread: 0,
      },
      unread,
      prepared?.ledger(sessionId, unread),
      prepared === undefined ? undefined : () => prepared.given(unread),
      prepared === undefined ? undefined : this.host.oneLinkOwedRead(prepared),
      prepared === undefined ? undefined : (id) => prepared.ledger(id, unread),
    ]
  }

  /**
   * A small read of one conversation, to work its state out from when it is said; null when it can't
   * be read alone.
   */
  async stateReadAlone(sessionId: string): Promise<(() => AgentState) | null> {
    return this.host.prepareLink<(() => AgentState) | null>(
      sessionId,
      (prepared) =>
        prepared === undefined
          ? null
          : () =>
              this.host.stateOf(
                ...this.whatItsStateIsReadFrom(
                  sessionId,
                  this.namesOneByOne(),
                  rowsUnreadOnce(),
                  // Something may be written before it is worked out, so nothing is kept from it.
                  new LinkStateReads(prepared.snapshot, false),
                ),
              ),
      () => null,
    )
  }

  readLink(
    parsed: NonNullable<ReturnType<typeof parseLinkTarget>>,
  ): ReadLinkAnswer | Promise<ReadLinkAnswer> {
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
        return { answer: noOwnerLink() }
      const piece =
        parsed.kind === 'piece'
          ? 'label' in parsed
            ? this.deps.store.workByLabel(parsed.label)
            : this.deps.store.workById(parsed.id)
          : null
      // Only an id can be said to be deleted: nothing here tells a deleted label from one never
      // given. A label with no work is the definite no that a plain number is drawn as text on.
      if (parsed.kind === 'piece' && piece === null)
        return { answer: 'label' in parsed ? noOwnerLink() : deletedLink('piece') }
      const sessionId = parsed.kind === 'conversation' ? parsed.id : piece!.owner
      if (this.host.settingAside().has(sessionId)) return { answer: unavailableLink(parsed.kind) }
      if (this.deps.store.recordedOne(sessionId) === null)
        return {
          answer:
            parsed.kind === 'conversation'
              ? deletedLink(parsed.kind)
              : unavailableLink(parsed.kind),
        }
      const unavailable = (): ReadLinkAnswer => ({
        answer: unavailableLink(parsed.kind),
        cacheable: false,
      })
      return this.host.prepareLink(
        sessionId,
        (prepared) => {
          try {
            const nameOf = this.namesOneByOne()
            const unread = rowsUnreadOnce()
            const read = this.whatItsStateIsReadFrom(sessionId, nameOf, unread, prepared)
            // An answer a write overtook is given, but what it read is not kept as the host's.
            const state =
              prepared === undefined || prepared.current
                ? this.host.stateOf(...read)
                : this.host.stateAsRead(...read)
            const named = this.host.workThatNames(
              sessionId,
              unread,
              prepared === undefined ? undefined : () => prepared.named(unread),
            )
            if (unread.count !== 0 || unread.ledgersSkipped !== 0)
              return { answer: unavailableLink(parsed.kind), cacheable: false }
            return {
              answer: {
                state: this.host.archived().has(sessionId) ? 'archived' : 'available',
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
            return unavailable()
          }
        },
        unavailable,
      )
    } catch {
      return { answer: unavailableLink(parsed.kind), cacheable: false }
    }
  }

  moveDestinationAvailable(sessionId: string): boolean {
    return (
      this.deps.store.recordedOne(sessionId) !== null &&
      !this.host.settingAside().has(sessionId) &&
      this.host.theOneInItsPlace(sessionId) === sessionId
    )
  }

  closeOffersForRecordedHandoff(session: HostedSession, handoff?: object): void {
    if (handoff === undefined) return
    const closing = this.host.offersClosedWithTheReply().get(handoff)
    this.host.offersClosedWithTheReply().delete(handoff)
    if (closing !== undefined) this.closeMoveOffersForReply(session, closing)
  }

  closeMoveOffersForReply(session: HostedSession, by: Caller): void {
    if (!aPersonIsAsking(by) || sessionSpeakingAs(by) !== null) return
    const source = session.id
    const offer = this.deps.store.latestMoveOffer?.(source)
    if (offer != null) {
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
    if (this.host.startupRepairs().has(input.sessionId))
      await this.host.settleBeforeUse(input.sessionId)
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
    const replying = this.host.slots().get(input.sessionId)?.session?.moveRequestHandoff
    if (replying != null && this.host.offersClosedWithTheReply().has(replying))
      return { outcome: 'refused', reason: MOVE_WORDS.ended }
    if (input.decision === 'here') {
      const response = await this.host
        .providerAnswers()
        .respondUserInput(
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
    const excerpt = offer.handover?.excerpt
    const attachments = excerpt === undefined ? (original.event.attachments ?? []) : []
    const previousRequest = original.event.movedFrom?.personRequest
    const personRequest = {
      text: excerpt ?? previousRequest?.text ?? original.event.text,
      files: [
        ...(excerpt === undefined ? (previousRequest?.files ?? []) : []),
        ...(asked.files ?? []),
      ],
    }
    const handover =
      offer.handover === undefined
        ? undefined
        : {
            text: moveHandoverText(asked.prompt, personRequest.text, personRequest.files),
            personRequest,
          }
    const text = handover?.text ?? original.event.text
    if (this.host.runsNow(offer.destination)) {
      try {
        this.host.aPersonsWindowTakesIt(offer.destination, theSurfaceAsking(by))
        await this.host.noPickIsOnItsWay(offer.destination)
        const targetSession = this.host.requireToMessage(offer.destination, by)
        await this.host.assertCanTakeTurn(targetSession, 'queue', {
          text,
          attached: attachments.length,
          from: this.host.originOf(by),
        })
      } catch (error) {
        return { outcome: 'refused', reason: errorMessage(error) }
      }
    }
    if (this.host.startupRepairs().has(offer.destination))
      await this.host.settleBeforeUse(offer.destination)
    const target = this.deps.store.recordedOne(offer.destination)
    if (target === null) return { outcome: 'refused', reason: MOVE_WORDS.unavailable }
    const handed = await recheckHandedPaths(attachments, target.cwd)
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
      const at = this.host.now()()
      const forNextStart = !this.host.runsNow(offer.destination)
      const destinationName = named?.title ?? this.host.whatToCallTheConversation(offer.destination)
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
          handover,
          handoverProfile: this.host.profileOf()(input.sessionId),
          destinationTitle: destinationName,
          archived: this.host.archived(),
          commands: this.host.movedRequests(),
          leavingTheArchive: this.host
            .finalizeAndArchive()
            .prepareArchiveRestoration(offer.destination, at),
          // As the rows commit: each running conversation's counter moves past its rows, and they
          // are shown.
          onRecorded: (entries) => {
            for (const entry of entries) {
              const session = this.host.slots().get(entry.sessionId)?.session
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
      const session =
        queued.forItsNextStart === true ? null : this.host.slots().get(offer.destination)?.session
      if (session != null) {
        if (!session.mailbox.some((one) => one.id === queued.messageId))
          session.mailbox.push({
            id: queued.messageId!,
            kind: 'work',
            text: queued.text,
            attachments: queued.attachments ?? [],
            since: this.host.now()(),
            authorship: {
              movedFrom: queued.movedFrom,
              ...(queued.relayedFrom === undefined
                ? {}
                : {
                    attribution: queued.attribution,
                    relayedFrom: queued.relayedFrom,
                    relayedFromProfile: queued.relayedFromProfile,
                  }),
            },
            origin: THE_PERSON_AT_A_WINDOW,
          })
        this.host.publishStateIfChanged(session)
        this.host.flushQueued(session)
      } else {
        void this.host
          .deliverWhenItRuns(offer.destination, text, by, handed.paths, async (to) => {
            if (to !== offer.destination) throw new Error(MOVE_WORDS.unavailable)
            const running = this.host.slots().get(to)?.session
            if (running != null) this.host.flushQueued(running)
          })
          .catch((error: unknown) =>
            console.warn(`A moved request is waiting to send: ${errorMessage(error)}`),
          )
      }
    }
    this.host.theWorldMoved('work')
    return recorded.decision
  }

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
    const slot = this.host.slots().get(askedBy)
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
    const answeredAlready = this.host.answeredInThisRun().get(aQuestionKey(askedBy, requestId))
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
      by,
      asked.move,
    )
    if (!decided) {
      return { outcome: 'refused', reason: MOVE_WORDS.ended, stillOpen: false }
    }
    // A string is one answer, never its individual characters.
    const said =
      response.kind === 'answer'
        ? Object.entries(response.answers).map(([part, answer]) => ({
            part,
            answer: typeof answer === 'string' ? [answer] : [...answer],
          }))
        : null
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

  async decideAQuestionThisAppAsked(
    askedBy: string,
    requestId: string,
    outcome: 'answered' | 'rejected',
    by: Caller,
    move?: MoveOffer,
  ): Promise<boolean> {
    const key = aQuestionKey(askedBy, requestId)
    this.host.answeredInThisRun().set(key, outcome)
    try {
      const slot = this.host.slots().get(askedBy)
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
      this.host.answeredInThisRun().delete(key)
    }
  }
}
