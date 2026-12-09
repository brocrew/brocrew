import { ASKED_TO_STOP } from '../../../shared/how-work-stopped'
import type { PermissionDecision, UserInputQuestion } from '../../../shared/runtime-ipc'
import { mcpToolGrantDoes, type KeptGrant } from './permission-offer'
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
      /**
       * Set with `cancel` on a card raised with `cancelStopsNothing`: Cancel stops no turn.
       * This and the fields below are display only; `answerFor` sends just the outcome.
       */
      stopsNothing?: true
      server?: ServersAsk
      /** The card's conversation-grant rule in words (`conversationGrantCovers`). */
      covers?: string
      /** What `allow_always` keeps, and where (`keptGrantOf`). */
      keeps?: KeptGrant
      /** The card's warning for this wide grant (`wideGrantWarning`). */
      warns?: string
      /** The tool and server this grant covers (`mcpToolGrantDoes`). */
      mcpToolCall?: { readonly server: string; readonly tool: string }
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
 * no options (typed), or a secret answer. Reject is still offered.
 */
export type AttentionLimit = 'multiple' | 'multi-select' | 'free-form' | 'secret'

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
  secret: 'the answer is sensitive — answer it on the card',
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
  if (decision.server !== undefined) {
    const says = whatAServersCardAnswerDoes(decision.decision.outcome, decision.server)
    if (says !== null) return says
  }
  if (decision.decision.outcome === 'cancel' && decision.stopsNothing === true) {
    return CANCEL_STOPS_NOTHING
  }
  if (decision.decision.outcome === 'allow_for_session' && decision.covers !== undefined) {
    return `allows this now and, for this conversation, what the provider’s rule covers: ${decision.covers}`
  }
  if (decision.decision.outcome === 'allow_always' && decision.keeps !== undefined) {
    return whatAlwaysAllowKeeps(decision.keeps)
  }
  if (decision.decision.outcome === 'allow_all_for_session' && decision.mcpToolCall !== undefined) {
    return mcpToolGrantDoes(decision.mcpToolCall)
  }
  return PERMISSION_EFFECTS[decision.decision.outcome]
}

/** What is kept and where, not what a later conversation does with it. */
function whatAlwaysAllowKeeps(keeps: KeptGrant): string {
  // Rule before file: the path is long, and the rule is what a person weighs.
  const what = keeps.rules === null ? '' : `: ${keeps.rules}`
  const where = keeps.file === null ? '' : `, in ${keeps.file}`
  const also =
    keeps.alsoForThisConversation === null
      ? ''
      : `; for this conversation it also covers: ${keeps.alsoForThisConversation}`
  return `${PERMISSION_EFFECTS.allow_always}${what}${where}${also}`
}

/**
 * For a card raised with `cancelStopsNothing`. Uses ASKED_TO_STOP so the negation
 * matches the sentence it negates.
 */
export const CANCEL_STOPS_NOTHING = `cancels the request; the turn is not ${ASKED_TO_STOP}`

/** MCP's accept and decline, said of the server. Null otherwise, so Cancel keeps its line. */
function whatAServersCardAnswerDoes(
  outcome: PermissionDecision['outcome'],
  server: ServersAsk,
): string | null {
  if (outcome === 'allow' && server.opensALink === true)
    return `${server.name} is told you opened its link`
  if (outcome === 'allow') return `${server.name} is told yes`
  if (outcome === 'deny') return `${server.name} is told no`
  return null
}

/**
 * The card's submit sends the whole form and is no AttentionDecision.
 * No count here: it changes while the card is open.
 */
export const ANSWER_SENDS_THE_FORM = 'the agent is given the answers you filled in here'

/** A Record, so a new outcome fails to build until it has a sentence. */
const PERMISSION_EFFECTS: Readonly<Record<PermissionDecision['outcome'], string>> = {
  allow: 'the agent may do this once',
  allow_for_session: 'allows this and what the provider’s rule covers for this conversation',
  allow_all_for_session: 'the agent may do anything of this kind for this conversation',
  allow_always: 'allows this and saves the provider’s rule beyond this conversation',
  deny: 'the agent is refused this one thing',
  // Unlike deny, cancel asks the whole turn to stop. Cards raised with
  // `cancelStopsNothing` show CANCEL_STOPS_NOTHING instead.
  cancel: `the whole turn is ${ASKED_TO_STOP}, and this request is refused`,
}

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
  if (only.secret === true) return 'secret'
  if (only.multiSelect === true) return 'multi-select'
  if (only.options.length === 0) return 'free-form'
  return null
}
