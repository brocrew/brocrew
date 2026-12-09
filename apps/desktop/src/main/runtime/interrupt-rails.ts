import type { SessionStatus } from '@brobot2/shared'
import type { RailPermanence } from '../../shared/refusals'
import type { RefusalRemedy } from '../../shared/refusals'

/**
 * no-such-agent stays a TOOL_REFUSALS word (stopTurn returns it as is). Each rail reads
 * target state that can change right after the read, so a refusal covers this call only.
 */
export const INTERRUPT_RAILS = [
  /**
   * Interrupting a provider settles its open requests as refusals (both adapters'
   * interrupt() call settleRequests), so cutting this turn would answer for the person.
   */
  'a-person-is-being-asked',
  'it-is-waiting-on-an-answer',
  /** Shared with TOOL_REFUSALS, so it means a launch in flight at both doors. */
  'that-conversation-has-not-started',
] as const

export type InterruptRail = (typeof INTERRUPT_RAILS)[number]

/** retryable is derived from this table, so the two cannot disagree. */
const PERMANENCE: Readonly<Record<InterruptRail, RailPermanence>> = {
  'a-person-is-being-asked': 'until-a-person-changes-it',
  'it-is-waiting-on-an-answer': 'until-a-person-changes-it',
  'that-conversation-has-not-started': 'while-this-holds',
}

export function interruptPermanenceOf(rail: InterruptRail): RailPermanence {
  return PERMANENCE[rail]
}

export function interruptRetryableOf(rail: InterruptRail): boolean {
  return interruptPermanenceOf(rail) === 'while-this-holds'
}

const REMEDY: Readonly<Record<InterruptRail, RefusalRemedy | null>> = {
  'a-person-is-being-asked': null,
  'it-is-waiting-on-an-answer': null,
  'that-conversation-has-not-started': 'make-the-same-call-when-this-settles',
}

export function interruptRemedyOf(rail: InterruptRail): RefusalRemedy | null {
  return REMEDY[rail]
}

export interface InterruptRefusalDetail {
  /** The conversation this call named, echoed back so a model can match refusal to request. */
  agent?: string
  askedOf?: string
  /**
   * What the pending permission asks, added by stopTurn when it refuses a-person-is-being-asked.
   */
  approval?: string
}

export interface InterruptRefusal {
  readonly rail: InterruptRail
  readonly permanence: RailPermanence
  readonly retryable: boolean
  readonly reason: string
  readonly remedy: RefusalRemedy | null
  readonly detail: InterruptRefusalDetail
}

/** Each sentence states a fact about this call or what to do, not how the system works. */
const INTERRUPT_SENTENCES: Readonly<Record<InterruptRail, string>> = {
  'a-person-is-being-asked':
    'that conversation is waiting for a person to answer something. Nothing was interrupted: carry on with something else, or say that you are blocked on it — cutting into it now would throw that question away and answer it as a refusal. Only the person answering ends this, and asking again will not.',
  'it-is-waiting-on-an-answer':
    'that conversation is waiting on an answer from the conversation this refusal names, so nothing was interrupted. If that is you, answer it with answer_question; otherwise it goes on once that one answers. The question went to that conversation, not to a person: cutting into it now would throw that question away and answer it as a refusal, and asking again will not interrupt it.',
  'that-conversation-has-not-started':
    'that conversation has not started yet, so there is nothing running to interrupt. It comes up or fails to launch on its own: ask again in a moment.',
}

/** Build the whole payload from the rail and its facts, so its policy fields cannot drift apart. */
export function refuseInterrupt(
  rail: InterruptRail,
  detail: InterruptRefusalDetail = {},
): InterruptRefusal {
  return {
    rail,
    permanence: interruptPermanenceOf(rail),
    retryable: interruptRetryableOf(rail),
    reason: INTERRUPT_SENTENCES[rail],
    remedy: interruptRemedyOf(rail),
    detail,
  }
}

/** @param status the target's status, or null when no provider is behind it yet. */
export function admitInterrupt(
  agent: string,
  status: SessionStatus | null,
  waitsForAgent = false,
): InterruptRefusal | null {
  if (status === null) return refuseInterrupt('that-conversation-has-not-started', { agent })
  if (status === 'waiting_permission' && !waitsForAgent)
    return refuseInterrupt('a-person-is-being-asked', { agent })
  return null
}
