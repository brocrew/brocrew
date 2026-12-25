import type { PermissionDecision, UserInputQuestion } from '../../../shared/runtime-ipc'
import type { UserInputRequestEvent } from './transcript'

/**
 * What a user-input request can be answered with, shared by the card and the overviews.
 * A request with no questions is approved by answering with nothing.
 */

/**
 * Set when an MCP server raised the card, so lines name the server, not the agent.
 * Never sent.
 */
export interface ServersAsk {
  readonly name: string
  /** The server's ask carries a link: Allow reads `I_OPENED_IT` and says the link was opened. */
  readonly opensALink?: true
}

export function serversAskOf(request: {
  readonly mcpServerAsks?: { readonly server: string; readonly url?: string } | undefined
}): ServersAsk | undefined {
  if (request.mcpServerAsks === undefined) return undefined
  return {
    name: request.mcpServerAsks.server,
    ...(request.mcpServerAsks.url === undefined ? {} : { opensALink: true as const }),
  }
}

/** A decision a surface can send WITHOUT opening the conversation. */
export type AttentionDecision =
  | {
      kind: 'permission'
      label: string
      decision: PermissionDecision
      /** The card's line under this answer (`whatAPressDoes`); display only. */
      does?: string
    }
  | { kind: 'answer'; label: string; questionId: string; option: string; server?: ServersAsk }
  /**
   * Positive answer to a zero-question request. Not an `answer`: there is no question id to key.
   * `consent` picks the line under the button.
   */
  | { kind: 'approve'; label: string; consent: ConsentAsked }
  | { kind: 'reject'; label: string; server?: ServersAsk }

/**
 * Why an overview offers no one-click answer: several questions, a multi-select,
 * or no options (typed). Reject is still offered.
 */
export type AttentionLimit = 'multiple' | 'multi-select' | 'free-form'

/**
 * `access-for-this-turn` is a Codex permission grant; the plan pair is Claude's
 * Enter/ExitPlanMode. A zero-question request with neither gets its own sentence.
 */
export type ConsentAsked =
  | 'access-for-this-turn'
  | NonNullable<UserInputRequestEvent['consent']>
  | 'a-consent-this-window-cannot-name'

export function consentAsked(request: UserInputRequestEvent): ConsentAsked {
  if (request.permission !== undefined) return 'access-for-this-turn'
  if (request.consent !== undefined) return request.consent
  return 'a-consent-this-window-cannot-name'
}

const REJECT: AttentionDecision = { kind: 'reject', label: 'Reject' }

/** What the card and the overviews offer on one user-input request. */
export interface UserInputOffer {
  positive: 'Answer' | 'Approve'
  /**
   * The line under the positive button. With no questions it is the approve decision's sentence.
   * Otherwise it describes the card's form submit, which no one-click decision covers.
   */
  positiveDoes: string
  rejectDoes: string
  /** The one-click decisions an overview can send, ending in Reject. */
  decisions: AttentionDecision[]
  /** Why an overview has no positive one-click here, or null when it has one. */
  limit: AttentionLimit | null
}

/** Takes the whole request: the approve sentence needs `permission` and `consent`. */
export function userInputOffer(request: UserInputRequestEvent): UserInputOffer {
  const questions = request.questions
  // Only the question count decides whether Approve is offered; `consentAsked` picks its sentence.
  if (questions.length === 0) {
    // One object: the card shows its sentence and the overview sends it.
    const approve: AttentionDecision = {
      kind: 'approve',
      label: 'Approve',
      consent: consentAsked(request),
    }
    return {
      positive: 'Approve',
      positiveDoes: whatThisAnswerDoes(approve),
      rejectDoes: whatThisAnswerDoes(REJECT),
      decisions: [approve, REJECT],
      limit: null,
    }
  }
  const only = questions.length === 1 ? questions[0] : undefined
  const limit = limitOf(questions, only)
  const server = serversAskOf(request)
  const reject: AttentionDecision =
    server === undefined ? REJECT : { kind: 'reject', label: REJECT.label, server }
  return {
    positive: 'Answer',
    positiveDoes:
      server === undefined
        ? ANSWER_SENDS_THE_FORM
        : `${server.name} gets the answers you filled in here`,
    rejectDoes: whatThisAnswerDoes(reject),
    decisions:
      limit === null && only !== undefined
        ? [
            ...only.options.map((option) => ({
              kind: 'answer' as const,
              label: option.label,
              questionId: only.id,
              option: option.label,
              ...(server === undefined ? {} : { server }),
            })),
            reject,
          ]
        : [reject],
    limit,
  }
}

/** Shared by the live overview and the person's queue. */
export const LIMIT_WORDS: Readonly<Record<AttentionLimit, string>> = {
  multiple: 'asks more than one question — answer it on the card',
  'multi-select': 'takes more than one answer — answer it on the card',
  'free-form': 'takes a typed answer — answer it on the card',
}

export function isRefusal(decision: AttentionDecision): boolean {
  if (decision.kind === 'reject') return true
  if (decision.kind === 'answer' || decision.kind === 'approve') return false
  return decision.decision.outcome === 'deny' || decision.decision.outcome === 'cancel'
}

export function whatThisAnswerDoes(decision: AttentionDecision): string {
  if (decision.kind === 'reject') {
    if (decision.server !== undefined) return `${decision.server.name} is told no`
    return 'declines; the agent is told nothing was answered'
  }
  if (decision.kind === 'approve') return CONSENT_EFFECTS[decision.consent]
  if (decision.kind === 'answer') {
    const who = decision.server === undefined ? 'the agent' : decision.server.name
    return `${who} is given “${decision.option}” as the answer`
  }
  return decision.does ?? ''
}

/**
 * The card's submit sends the whole form and is no AttentionDecision.
 * No count here: it changes while the card is open.
 */
export const ANSWER_SENDS_THE_FORM = 'the agent is given the answers you filled in here'

const CONSENT_EFFECTS: Readonly<Record<ConsentAsked, string>> = {
  'access-for-this-turn': 'Allowed for this turn only',
  'start-planning': 'the agent starts planning, in the provider’s own plan mode',
  'stop-planning': 'the agent stops planning, and its plan mode ends',
  'a-consent-this-window-cannot-name':
    'approves without an answer. BroCrew can’t tell what else happens.',
}

/** See {@link AttentionLimit}. Null means this question can be answered with one click. */
function limitOf(
  questions: readonly UserInputQuestion[],
  only: UserInputQuestion | undefined,
): AttentionLimit | null {
  if (only === undefined) return 'multiple'
  if (only.multiSelect === true) return 'multi-select'
  if (only.options.length === 0) return 'free-form'
  return null
}
