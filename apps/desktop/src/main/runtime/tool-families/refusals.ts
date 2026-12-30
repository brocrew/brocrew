import type { InterruptRefusal } from '../interrupt-rails'
import type { QuestionRefusal } from '../question-rails'
import { type RailPermanence, type SpawnRefusal, problemsInItsOwnWords } from '../spawn-rails'
import {
  type RefusalRemedy,
  type RefusalFacts,
  type ToolRefusal,
  isRailPermanence,
  isRefusalRemedy,
  refusalToldOf,
} from '../../../shared/refusals'
import type { ReplyRefusal } from '../reply-rails'
import { type ResourceRefusal } from '../../resources/resources'
import { THEME_TOOL_REASONS } from '../../themes/tool-words'
import { appOnlyRefusalQuote } from '../agent-tool-answer-words'

// Tool refusal vocabulary, payloads and carriers; admission remains at the host.

export type { ToolRefusal } from '../../../shared/refusals'

export const TOOL_PERMANENCE: Readonly<Record<ToolRefusal, RailPermanence>> = {
  'theme-invalid': 'while-this-holds',
  'theme-is-built-in': 'permanent',
  'theme-exists': 'while-this-holds',
  'theme-unknown': 'while-this-holds',
  'theme-too-large': 'while-this-holds',
  'no-such-agent': 'permanent',
  'malformed-request': 'permanent',
  'agent-cannot-take-a-message': 'until-a-person-changes-it',
  // A launch in flight settles without anyone acting. INTERRUPT_RAILS uses this word too,
  // so its permanence must match.
  'that-conversation-has-not-started': 'while-this-holds',
  'that-agent-is-you': 'permanent',
  // Someone has to act first; waiting does not clear it.
  'agent-did-not-start': 'until-a-person-changes-it',
  'agent-took-too-long-to-start': 'while-this-holds',
  'the-start-it-waited-on-did-not-happen': 'while-this-holds',
  // Clears once the machine frees open files, processes or memory.
  'agent-could-not-start-just-now': 'while-this-holds',
  // Someone must fix the provider's program or its folder first.
  'agent-could-not-be-started': 'until-a-person-changes-it',
  'agent-name-taken': 'permanent',
  // Answered, taken back and closed are terminal.
  'that-piece-was-already-answered': 'permanent',
  'that-piece-was-already-taken-back': 'permanent',
  'that-work-is-being-sent': 'while-this-holds',
  // Who created an agent never changes, so the same call is refused for good.
  'may-not-write-rules': 'permanent',
  // The caller's own root: waiting cannot change that.
  'that-is-your-own-work': 'permanent',
  // A stop in flight; clears once it has landed.
  'that-conversation-is-still-stopping': 'while-this-holds',
  'that-conversation-could-not-be-resumed': 'until-a-person-changes-it',
  // Clears once the machine frees a descriptor, process slot or memory.
  'that-conversation-could-not-be-woken-just-now': 'while-this-holds',
  // Clears once the server is back, as after a restart.
  'that-server-cannot-be-reached': 'while-this-holds',
  // Calling again could do it twice.
  'that-server-may-have-it': 'permanent',
  'no-piece-by-that-name': 'permanent',
  'that-piece-has-ended': 'permanent',
  'that-piece-was-already-closed': 'permanent',
  'no-work-of-your-own': 'permanent',
  'work-record-unavailable': 'while-this-holds',
  'no-agent-by-that-name': 'permanent',
  'server-already-registered': 'permanent',
}

const TOOL_REMEDY: Readonly<Record<ToolRefusal, RefusalRemedy | null>> = {
  'theme-invalid': 'change-what-you-sent-and-call-again',
  'theme-exists': 'change-what-you-sent-and-call-again',
  'theme-unknown': 'change-what-you-sent-and-call-again',
  'theme-too-large': 'change-what-you-sent-and-call-again',
  'theme-is-built-in': null,
  'no-such-agent': null,
  'malformed-request': null,
  'agent-cannot-take-a-message': null,
  // A rail carries an act exactly when it is while-this-holds; a test asserts this both ways.
  'that-conversation-has-not-started': 'make-the-same-call-when-this-settles',
  'that-agent-is-you': null,
  'agent-did-not-start': null,
  'agent-took-too-long-to-start': 'make-the-same-call-when-this-settles',
  'the-start-it-waited-on-did-not-happen': 'make-the-same-call-when-this-settles',
  'agent-could-not-start-just-now': 'make-the-same-call-when-this-settles',
  'agent-could-not-be-started': null,
  'agent-name-taken': null,
  'that-piece-was-already-answered': null,
  'that-piece-was-already-taken-back': null,
  'that-work-is-being-sent': 'make-the-same-call-when-this-settles',
  'may-not-write-rules': null,
  'that-conversation-is-still-stopping': 'make-the-same-call-when-this-settles',
  'that-conversation-could-not-be-resumed': null,
  'that-conversation-could-not-be-woken-just-now': 'make-the-same-call-when-this-settles',
  'that-server-cannot-be-reached': 'make-the-same-call-when-this-settles',
  'that-server-may-have-it': null,
  'no-piece-by-that-name': null,
  'that-piece-has-ended': null,
  'that-piece-was-already-closed': null,
  'no-work-of-your-own': null,
  'work-record-unavailable': 'make-the-same-call-when-this-settles',
  'no-agent-by-that-name': null,
  'server-already-registered': null,
  'that-is-your-own-work': null,
}

export function toolRemedyOf(rail: ToolRefusal): RefusalRemedy | null {
  return TOOL_REMEDY[rail]
}

export type PublishedRefusal = {
  readonly outcome: 'refused'
  readonly rail: string
  readonly permanence: RailPermanence
  readonly retryable: boolean
  readonly reason: string

  readonly remedy: RefusalRemedy | null
  /**
   * `object` because each door's ...RefusalDetail is an interface, and interfaces have no
   * index signature, so they would not fit Record<string, unknown>.
   */
  readonly detail: object
}

export interface ToolRefusalPayload {
  readonly outcome: 'refused'
  readonly rail: ToolRefusal
  readonly permanence: RailPermanence
  readonly retryable: boolean
  readonly reason: string
  readonly remedy: RefusalRemedy | null
  readonly detail: Readonly<Record<string, unknown>>
}

export const TOOL_SENTENCES: Readonly<Record<ToolRefusal, string>> = {
  ...THEME_TOOL_REASONS,
  'no-such-agent':
    'no conversation available to this call goes by that id or piece label, so nothing was done. list_agents names the conversations this app can run; list_profiles names every agent this app holds.',
  'malformed-request':
    'the arguments did not match what this tool accepts, so nothing was done. The problems are listed in the detail: fix each one and call this tool again.',
  'agent-cannot-take-a-message':
    'ask a person to inspect why that conversation cannot take a message; do what you can here. Nothing was queued, and retrying will not help until its state changes.',
  // Said by more than one tool, so it names no one tool's act.
  'that-conversation-has-not-started':
    'that conversation has not started yet, so nothing was done to it. It comes up or fails to launch on its own: make the same call again in a moment.',
  'that-agent-is-you':
    'that is this conversation: a conversation cannot send itself a message, so nothing was queued. Whatever you meant to send, do it yourself — or send it to another agent.',
  // Says no rule refused it: the row reads 'refused', and a failed launch is not a policy.
  'agent-did-not-start':
    'ask a person to read the detail and decide whether to start that conversation again. It did not start, no rule refused it, and nothing was sent: somebody stopped it first or a person must fix something.',
  'agent-took-too-long-to-start':
    'that agent\u2019s conversation did not answer in time and was stopped before it started, so nothing was sent. Nobody has to act: make the same call again.',
  'the-start-it-waited-on-did-not-happen':
    'your conversation with that agent was still starting and never came up, so nothing was given. Give it again: that starts a new one.',
  // The act comes first: a tool result's summary is cut at 200 characters.
  'agent-could-not-start-just-now':
    'that agent\u2019s conversation could not be started just now, so nothing was sent. Make the same call again in a moment: its provider could not be started because this machine ran short of open files, processes or memory, which usually clears by itself.',
  // 'may': Node also reports a missing working folder as a missing program.
  'agent-could-not-be-started':
    'that agent\u2019s conversation could not be started, so nothing was sent. Starting it again will not help until a person has looked: this machine could not run its provider\u2019s program \u2014 it may be missing or not runnable, or the folder it runs in may be gone. The detail names the error.',
  'agent-name-taken':
    'there is already an agent with that name, so nothing was created. Names are compared without case. Choose a different name, or use the agent that exists.',
  'that-piece-was-already-answered':
    'that piece was already answered, so there was nothing to take back and nothing was done. Read the reply first; for genuinely new work, give it with give_work. Its label, the outcome the agent gave and the resources its reply handed in, if any, are in the detail.',
  'that-piece-was-already-taken-back':
    'that piece was already taken back, so nothing was done. No further action on this piece is owed.',
  'that-work-is-being-sent':
    'the message carrying that work is being sent right now, so nothing was done: make this call again once it has gone. Work cannot be taken back or closed while that message is mid-flight.',
  'may-not-write-rules':
    'Only the person and the profile that created an agent can change its standing rules. Propose the change with propose_agent_rules. Nothing was written.',
  // Said by more than one tool, so it names no one tool's act.
  'that-is-your-own-work':
    'that is this conversation\u2019s own work, from a person, so nothing was done: ask a person with ask_question naming it, and answer the person here when it is done. Close or withdraw a piece under a conversation’s own work.',
  // Gives the rule, not just 'not yet', so a model does not look for another way in.
  'that-conversation-is-still-stopping':
    'that conversation has not been confirmed stopped since its last run, so it was not started and nothing was sent. Make the same call again in a moment: two runs of one conversation must never overlap.',
  'that-conversation-could-not-be-resumed':
    'that conversation could not be started again, so nothing was sent. Sending again will not help until a person has looked: its provider may need signing in again, or could not be started.',
  'that-conversation-could-not-be-woken-just-now':
    'that conversation could not be started just now, so nothing was sent. Make the same call again in a moment: its provider could not be started because this machine ran short of open files, processes or memory, which usually clears by itself.',
  // Said by message_agent and give_work, to a conversation there or a new one.
  'that-server-cannot-be-reached':
    'the server that conversation runs on cannot be reached just now, so nothing was done. It may be restarting: make the same call again in a minute or two, and tell a person if it stays unreachable. A new conversation there cannot start until it is back either.',
  'that-server-may-have-it':
    'the link to that server broke while this was being sent, so it may have arrived. Look at the conversation before you send it again.',
  'no-piece-by-that-name':
    'no piece by that name is available to this call, so nothing was done. Check its label or id with search_work or list_tasks.',
  // Fallback for anEndedPieceSaid, used for a state it does not name.
  'that-piece-has-ended':
    'that piece has ended — answered, closed or taken back — so nothing was changed: its last word stands. Only its title may still be changed.',
  'that-piece-was-already-closed':
    'that piece was already closed, so nothing was done. No further action on this piece is owed.',
  'work-record-unavailable': 'Your current work could not be read. Try again in a moment.',
  'no-work-of-your-own':
    'This is not a recorded person request. Use give_work for an agent’s work.',
  'no-agent-by-that-name':
    'name an agent by the profile list_profiles gives it: no agent has that profile, so there is no record to read. list_profiles without profile names every agent.',
  // The general form; `request_mcp_server` says it with the name it met.
  'server-already-registered':
    'use the tools of the server already registered by that name or at that address, or ask again with another name if yours is a different server. A request cannot change a registered server, so nothing was asked.',
}

/** `retryable` is derived from `permanence`, so the two cannot disagree. */
export function refuseTool(
  rail: ToolRefusal,
  detail: Readonly<Record<string, unknown>> = {},
): ToolRefusalPayload {
  const permanence = TOOL_PERMANENCE[rail]
  return {
    outcome: 'refused',
    rail,
    permanence,
    retryable: permanence === 'while-this-holds',
    reason: TOOL_SENTENCES[rail],
    remedy: toolRemedyOf(rail),
    detail,
  }
}

/**
 * Malformed: the caller's own problems, then up to three fields it sent that `tool` does not take.
 * A new detail object, so names the caller sent stay outside this app's own words.
 */
export function unknownFieldsRefused(
  tool: string,
  use: string,
  unknown: readonly string[],
  detail: { readonly problems: readonly string[] },
): ToolRefusalPayload {
  const names = unknown.slice(0, 3).map((key) => {
    const name = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(key) ? key : 'unknown field'
    return `${name}: not a field of ${tool}; use ${use}`
  })
  if (unknown.length > 3) names.push('Other unknown fields were also sent.')
  return refuseTool('malformed-request', { problems: [...detail.problems, ...names] })
}

export function refusalSaid(reason: string): string {
  if (reason.startsWith('Not sent:')) return reason
  const words = reason.replace(/,? so nothing was sent(?=[.;]|$)/u, '')
  return `Not sent: ${words}`
}

export function carryRailRefusal(refusal: SpawnRefusal): PublishedRefusal {
  return { outcome: 'refused', ...refusal }
}

export function carryReplyRefusal(refusal: ReplyRefusal | ResourceRefusal): PublishedRefusal {
  return { outcome: 'refused', ...refusal }
}

export function carryInterruptRefusal(refusal: InterruptRefusal): PublishedRefusal {
  return { outcome: 'refused', ...refusal }
}

export function carryQuestionRefusal(refusal: QuestionRefusal): PublishedRefusal {
  return { outcome: 'refused', ...refusal }
}

/**
 * What the window could not do for the person, or may not have done. Recorded as a refusal is: the
 * call itself succeeded, so its row would otherwise say that it was done.
 */
function notDoneIn(outcome: unknown, says = ''): RefusalFacts | null {
  if (outcome !== 'not-done' && outcome !== 'not-known') return null
  const retryable = outcome === 'not-done'
  return {
    rail: outcome,
    permanence: retryable ? 'while-this-holds' : 'permanent',
    retryable,
    remedy: null,
    told: refusalToldOf(says),
  }
}

/**
 * Null when the answer is neither a refusal nor something not done. A refused payload that cannot
 * be read is logged rather than recorded with a blank rail.
 */
export function refusalIn(
  tool: string,
  structured: Readonly<Record<string, unknown>> | undefined,
  text?: string,
): RefusalFacts | null {
  const facts = thePolicyFactsIn(tool, structured)
  if (facts === null) return notDoneIn(structured?.['outcome'], text)
  // Detail stays in the model's answer; the ledger adds only the reviewed app-only clauses, and a
  // request's problems when they are all this app's words.
  const told = appOnlyRefusalQuote(structured, text, problemsInItsOwnWords(structured?.['detail']))
  return typeof told === 'string' && told !== '' ? { ...facts, told: refusalToldOf(told) } : facts
}

function thePolicyFactsIn(
  tool: string,
  structured: Readonly<Record<string, unknown>> | undefined,
): RefusalFacts | null {
  if (structured === undefined || structured['outcome'] !== 'refused') return null
  const rail = structured['rail']
  const permanence = structured['permanence']
  const retryable = structured['retryable']
  // An unrecognised remedy reads as none, so the row still records which rule stopped the call.
  const remedy = structured['remedy']
  const said = isRefusalRemedy(remedy) ? remedy : null
  if (typeof rail === 'string' && rail.length > 0 && isRailPermanence(permanence)) {
    if (typeof retryable === 'boolean') return { rail, permanence, retryable, remedy: said }
  }
  console.warn(
    `${tool} refused a call with a payload this app cannot record: ` +
      `rail=${typeof rail} permanence=${String(permanence)} retryable=${typeof retryable}`,
  )
  return null
}
