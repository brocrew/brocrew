import { agentStateWords } from '../../../shared/agent-state'
import type { AgentState } from '../../../shared/agent-state-contracts'
import type { HeldWork } from '../../../shared/task-contracts'
import {
  facetsForRecord,
  facetsOfState,
  standingOf,
  standingWord,
  type AgentFacets,
} from './agent-state'

/**
 * # Who counts as idle, and who is working
 *
 * One reading for every list: the rail, the team list, a holder's own wait line, the panel of
 * agents and the Connections count take it from here. An agent is idle when the host says it is
 * idle; stalled or answered work it holds is then its own word, and a background job is not
 * working. The held work is what the host read of a running conversation, so a conversation
 * the host did not read says nothing of it.
 */
export interface ConversationReading {
  readonly state: AgentState
  /** Where the work it holds stands, when the host read it. */
  readonly work?: HeldWork | undefined
}

/**
 * The facets the host's state and the work it holds say of a conversation: the composition the
 * open conversation's plate already makes ({@link facetsForRecord}), for a row with no record here.
 */
export function facetsOfConversation(reading: ConversationReading): AgentFacets {
  return facetsForRecord(
    { agentState: reading.state },
    reading.work === undefined ? {} : { work: reading.work },
  )
}

/** Whether the conversation reads idle: the host says idle and it holds no stalled or answered work. */
export function readsIdle(reading: ConversationReading): boolean {
  return standingOf(facetsOfConversation(reading)) === 'idle'
}

/**
 * The word a list says of the conversation: the host's, but held work is said where idle was.
 * A caller that already has the conversation's facets passes them, so they are made once.
 */
export function wordOfConversation(
  reading: ConversationReading,
  facets: AgentFacets = facetsOfConversation(reading),
): string {
  const standing = standingOf(facets)
  return standing === 'stalled' || standing === 'answered'
    ? standingWord(facets, reading.state)
    : agentStateWords(reading.state)
}

/** How many are running a turn, in the words every count of them says. */
export function workingWords(count: number): string {
  return `${count} working`
}

/**
 * Running a turn. A background job is not a turn: its row reads "running in the background". Nor is
 * a wait for a model or effort pick, which holds the words that would open one.
 */
export function isWorking(state: AgentState): boolean {
  if (state.is === 'active' && state.waitingForAPick !== undefined) return false
  return facetsOfState(state).doing === 'working'
}

/** A turn or a background job is running: its context is still moving, so it is read. */
export function hasWorkRunning(state: AgentState): boolean {
  return isWorking(state) || state.is === 'in-the-background'
}
