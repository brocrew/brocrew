import type {
  AnswerAck,
  ProviderAnswerAck,
  RuntimeChangeMessage,
} from '../../../shared/runtime-ipc'
import { answerRefusalOf, type PermissionDecision, type UserInputResponse } from '@brobot2/runtime'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { NO_LONGER_WAITING } from './server-requests'
import { type Caller, whoDidIt } from '../conversation-caller'
import type { HostedSession } from './hosted-session'
import type { TheWordsOfAQuestion } from './session-slot'
import type { UserDecisionEvent } from '../../../shared/conversation-events'
import type { SessionStore } from '../../db/session-store'

/** What ProviderAnswers reaches in RuntimeHost, each read only when called. */
interface ProviderAnswersHost {
  startupRepairs(): ReadonlySet<string>
  interruptWaitMs(): number
  aPersonAnswersAQuestionThisAppAsked(
    askedBy: string,
    requestId: string,
    asked: TheWordsOfAQuestion,
    response: UserInputResponse,
    by: Caller,
  ): Promise<AnswerAck>
  aPersonsAnswerComesTooLate(
    sessionId: string,
    requestId: string,
    by: Caller,
  ): ProviderAnswerAck | null
  isCurrentLife(session: HostedSession): boolean
  now(): number
  publishOurs(session: HostedSession, event: UserDecisionEvent): void
  publishStateIfChanged(session: HostedSession): void
  record(session: HostedSession, write: () => void, table?: string): void
  requireToAnswer(sessionId: string, by: Caller, requestId: string): HostedSession
  settleBeforeUse(owner: string): Promise<void>
  theWordsOf(askedBy: string, requestId: string): TheWordsOfAQuestion | undefined
  theWorldMoved(what: RuntimeChangeMessage['what']): void
}

type ProviderAnswersDeps = { readonly store: Pick<SessionStore, 'endPlanMode' | 'startPlanMode'> }

/** A person's answer to a provider's permission request or question, bounded and then recorded. */
export class ProviderAnswers {
  constructor(
    private readonly readDeps: () => ProviderAnswersDeps,
    private readonly host: ProviderAnswersHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): ProviderAnswersDeps {
    return this.readDeps()
  }

  private refusalOf(sessionId: string, requestId: string, error: unknown): AnswerAck | null {
    const refusal = answerRefusalOf(error)
    if (refusal === null) return null
    console.warn(
      `runtime session ${sessionId}: answering ${requestId} was refused (${refusal}): ${errorMessage(error)}`,
    )
    if (refusal === 'not-usable' || refusal === 'not-kept') {
      return {
        outcome: 'refused',
        reason:
          refusal === 'not-kept'
            ? '“always” could not be kept, so nothing was sent — this request is still waiting'
            : 'that answer cannot be sent: every question needs one that says something',
        stillOpen: true,
      }
    }
    return {
      outcome: 'refused',
      reason:
        refusal === 'not-pending'
          ? // ⚠️ **True on EVERY path to `not-pending`, which the first draft was not** (085 review).
            NO_LONGER_WAITING
          : 'that is not one of the responses this request offers',
      stillOpen: false,
    }
  }

  async respondPermission(
    sessionId: string,
    requestId: string,
    decision: PermissionDecision,
    by: Caller,
    cardOrdinal?: number,
  ): Promise<ProviderAnswerAck> {
    const over = this.host.aPersonsAnswerComesTooLate(sessionId, requestId, by)
    if (over !== null) return over
    const session = this.host.requireToAnswer(sessionId, by, requestId)
    return await this.answerTheProvider(
      session,
      requestId,
      cardOrdinal,
      () => session.handle.respondPermission(requestId, decision),
      () => this.aPermissionWasTaken(session, requestId, decision, by),
    )
  }

  private aPermissionWasTaken(
    session: HostedSession,
    requestId: string,
    decision: PermissionDecision,
    by: Caller,
  ): void {
    this.recordPlanPhase(session)
    this.host.publishStateIfChanged(session)
    const stopsNothing =
      decision.outcome === 'cancel' && session.cancelsThatStopNothing.has(requestId)
    session.cancelsThatStopNothing.delete(requestId)
    if (decision.outcome === 'allow_for_session' || decision.outcome === 'allow_all_for_session')
      session.grantedForTheConversation = true
    this.host.publishOurs(session, {
      type: 'user_decision',
      requestId,
      outcome: decision.outcome,
      by: whoDidIt(by),
      ...(stopsNothing ? { stopsNothing: true as const } : {}),
    })
    this.host.theWorldMoved('work')
  }

  async respondUserInput(
    sessionId: string,
    requestId: string,
    response: UserInputResponse,
    by: Caller,
    cardOrdinal?: number,
  ): Promise<ProviderAnswerAck> {
    if (this.host.startupRepairs().has(sessionId)) await this.host.settleBeforeUse(sessionId)
    const asked = this.host.theWordsOf(sessionId, requestId)
    if (asked !== undefined) {
      return await this.host.aPersonAnswersAQuestionThisAppAsked(
        sessionId,
        requestId,
        asked,
        response,
        by,
      )
    }
    const over = this.host.aPersonsAnswerComesTooLate(sessionId, requestId, by)
    if (over !== null) return over
    const session = this.host.requireToAnswer(sessionId, by, requestId)
    return await this.answerTheProvider(
      session,
      requestId,
      cardOrdinal,
      () => session.handle.respondUserInput(requestId, response),
      () => this.aQuestionWasTaken(session, requestId, response, by),
    )
  }

  private aQuestionWasTaken(
    session: HostedSession,
    requestId: string,
    response: UserInputResponse,
    by: Caller,
  ): void {
    this.recordPlanPhase(session)
    this.host.publishOurs(session, {
      type: 'user_decision',
      requestId,
      outcome: response.kind === 'answer' ? 'answered' : 'rejected',
      by: whoDidIt(by),
    })
    this.host.theWorldMoved('work')
  }

  private answerTheProvider(
    session: HostedSession,
    requestId: string,
    cardOrdinal: number | undefined,
    answer: () => Promise<void>,
    taken: () => void,
  ): Promise<ProviderAnswerAck> {
    if (cardOrdinal !== undefined && session.openCards.get(requestId)?.ordinal !== cardOrdinal) {
      return Promise.resolve({ outcome: 'refused', reason: NO_LONGER_WAITING, stillOpen: false })
    }
    const card = session.openCards.get(requestId)
    if (card) card.answered = true
    let answering: Promise<void>
    try {
      answering = answer()
    } catch (error) {
      answering = Promise.reject(error)
    }
    return new Promise<ProviderAnswerAck>((resolve, reject) => {
      let released = false
      const bound = setTimeout(() => {
        released = true
        resolve({ outcome: 'unacknowledged', waitedMs: this.host.interruptWaitMs() })
      }, this.host.interruptWaitMs())
      answering
        .then(
          () => {
            clearTimeout(bound)
            session.openCards.delete(requestId)
            session.answersWithoutWord.delete(requestId)
            if (!released || this.host.isCurrentLife(session)) taken()
            resolve({ outcome: 'taken' })
          },
          (error: unknown) => {
            clearTimeout(bound)
            if (card) card.answered = false
            // The first one is what its server may have taken: later ones met a link already lost.
            if (answerRefusalOf(error) === null && !session.answersWithoutWord.has(requestId))
              session.answersWithoutWord.set(requestId, taken)
            if (released) throw error
            const refused = this.refusalOf(session.id, requestId, error)
            if (refused === null) throw error
            if (refused.outcome === 'refused' && !refused.stillOpen) {
              session.openCards.delete(requestId)
            }
            resolve(refused)
          },
        )
        .catch((error: unknown) => {
          if (!released) {
            reject(error)
            return
          }
          console.warn(
            `runtime session ${session.id}: answering ${requestId} did not complete after the host stopped waiting: ${errorMessage(error)}`,
          )
        })
    })
  }

  recordPlanPhase(session: HostedSession): void {
    const { effective, requested } = session.handle.settings.planMode
    if (effective !== requested) return
    if (effective === session.planAsRecorded) return
    this.host.record(
      session,
      () =>
        effective
          ? this.deps.store.startPlanMode(session.id, this.host.now())
          : this.deps.store.endPlanMode(session.id, this.host.now()),
      'provider_session',
    )
    session.planAsRecorded = effective
    this.host.publishStateIfChanged(session)
  }
}
