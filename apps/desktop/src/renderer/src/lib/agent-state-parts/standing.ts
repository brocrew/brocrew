import type { ConversationWait } from '../../../../shared/task-contracts'
import type { AgentState, AgentStateArmFacts } from '../../../../shared/agent-state-contracts'
import { SCHEDULED, agentStateArm, agentStateWords } from '../../../../shared/agent-state'
import { BACKGROUND_WORD } from '../background-work'
import { WORK_STATE_WORD } from '../work-report'
import { type AgentFacets, DOING_WORD, NEEDS_YOU, summonsAttention } from './facets'

export const STANDINGS = [
  'unknown',
  'idle',
  /**
   * Not in a turn, but something it started is still running, so not `working`.
   */
  'background',
  /** Another agent waits on an answer from this one. */
  'owes',
  'scheduled',
  /**
   * One standing for both waits where another agent owes the next move; standingWord says which.
   */
  'elsewhere',
  'stalled',
  'answered',
  'disconnected',
  'working',
  'waiting',
] as const

export type Standing = (typeof STANDINGS)[number]

/**
 * The one conversation wait a person owes. It comes from the host's verdict, so it can be set
 * when no card is open here.
 */
export function waitSummonsAPerson(waiting: ConversationWait | undefined): boolean {
  return waiting === 'waiting-on-a-person'
}

export function standingOf(facets: AgentFacets): Standing {
  // Ranked by agentStateArm, so the word and the host's state rank a conversation the same way.
  // This adds `unknown` and the idle arm's held work.
  const arm = agentStateArm(armFactsOf(facets))
  if (arm === 'needs-you') return 'waiting'
  // After needs-you, `unknown` (the host has said nothing) outranks every other fact.
  if (facets.doing === undefined || facets.doing === 'unknown') return 'unknown'
  switch (arm) {
    case 'disconnected':
      return 'disconnected'
    case 'active':
      return 'working'
    case 'waiting-on-an-answer':
      return 'elsewhere'
    case 'owes-an-answer':
      return 'owes'
    case 'in-the-background':
      return 'background'
    case 'scheduled':
      return 'scheduled'
    case 'waiting-on-a-worker':
      return 'elsewhere'
    case 'idle':
      if (facets.work?.state === 'stalled') return 'stalled'
      return facets.work?.state === 'answered' ? 'answered' : 'idle'
  }
}

/**
 * `needsYou` also takes the host's verdict on the wait, which can be a person's with no card open.
 */
function armFactsOf(facets: AgentFacets): AgentStateArmFacts {
  return {
    needsYou: summonsAttention(facets.needing) || waitSummonsAPerson(facets.waiting),
    disconnected: facets.disconnected === true,
    active: facets.doing !== undefined && facets.doing !== 'idle' && facets.doing !== 'unknown',
    waitingOnAWorker: facets.waiting === 'waiting-on-a-worker',
    waitingOnAnAnswer: facets.waiting === 'waiting-on-an-answer',
    owesAnAnswer: facets.owes !== undefined,
    inTheBackground: facets.detached === true,
    scheduled: facets.scheduled === true,
  }
}

export function workLeftBehind(
  facets: Pick<AgentFacets, 'detached' | 'scheduled'>,
): 'background' | 'scheduled' | null {
  const arm = agentStateArm({
    needsYou: false,
    active: false,
    waitingOnAnAnswer: false,
    inTheBackground: facets.detached === true,
    scheduled: facets.scheduled === true,
    waitingOnAWorker: false,
  })
  return arm === 'in-the-background' ? 'background' : arm === 'scheduled' ? 'scheduled' : null
}

/** standingOf's word with its detail: which wait or needing, plus the host state's details. */
export function standingWord(facets: AgentFacets, state?: AgentState): string {
  const standing = standingOf(facets)
  if (standing === 'owes') {
    if (state?.is === 'owes-an-answer') return agentStateWords(state)
    return facets.owes === undefined
      ? standing
      : agentStateWords({ is: 'owes-an-answer', to: facets.owes })
  }
  if (standing === 'background')
    return agentStateWords(
      state?.is === 'in-the-background' ? state : { is: 'in-the-background', what: null },
    )
  if (standing === 'scheduled')
    return agentStateWords(state?.is === 'scheduled' ? state : { is: 'scheduled', dueAt: null })
  // `facets.waiting` is always one of the two waits here (pinned by a test); the fallback avoids
  // `!`.
  if (standing === 'elsewhere') {
    if (state?.is === 'waiting-on-an-answer' || state?.is === 'waiting-on-a-worker') {
      return agentStateWords(state)
    }
    return facets.waiting === undefined ? standing : WORK_STATE_WORD[facets.waiting]
  }
  if (standing === 'stalled') return WORK_STATE_WORD.stalled
  if (standing === 'working')
    return agentStateWords(state?.is === 'active' ? state : { is: 'active' })
  if (standing === 'answered') {
    const outcome = facets.work?.state === 'answered' ? facets.work.outcome : null
    return outcome === null ? WORK_STATE_WORD.answered : `${WORK_STATE_WORD.answered} (${outcome})`
  }
  if (standing !== 'waiting') return standing
  // A plan go-ahead is not named: it does not summon a person.
  return summonsAttention(facets.needing) ? `${NEEDS_YOU}: ${facets.needing}` : NEEDS_YOU
}

/**
 * The standing's word where the avatar's face hides a fact, or for a plain `working` turn;
 * else the DOING word.
 */
export function plateWord(facets: AgentFacets, state?: AgentState): string {
  const standing = standingOf(facets)
  return standing === 'waiting' ||
    standing === 'owes' ||
    standing === 'background' ||
    standing === 'scheduled' ||
    standing === 'elsewhere' ||
    standing === 'stalled' ||
    standing === 'answered' ||
    standing === 'disconnected'
    ? standingWord(facets, state)
    : standing === 'working' && facets.doing === 'working'
      ? standingWord(facets, state)
      : DOING_WORD[facets.doing ?? 'unknown']
}

export function capitalise(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

export const STANDING_LABEL: Record<Standing, string> = {
  unknown: 'Unknown',
  idle: 'Idle',
  background: capitalise(BACKGROUND_WORD.running),
  scheduled: capitalise(SCHEDULED),
  // The pill names the family; standingWord names which wait.
  elsewhere: 'Waiting on another agent',
  owes: 'Owes another agent an answer',
  stalled: capitalise(WORK_STATE_WORD.stalled),
  answered: capitalise(WORK_STATE_WORD.answered),
  disconnected: capitalise(agentStateWords({ is: 'disconnected' })),
  working: capitalise(agentStateWords({ is: 'active' })),
  waiting: capitalise(NEEDS_YOU),
}

export const STANDING_TONE: Record<Standing, string> = {
  unknown: '',
  idle: '',
  // Blank: nothing runs here and no person is asked.
  scheduled: '',
  elsewhere: '',
  owes: '',
  stalled: '',
  answered: '',
  disconnected: '',
  background: 'live',
  working: 'live',
  waiting: 'waiting',
}
