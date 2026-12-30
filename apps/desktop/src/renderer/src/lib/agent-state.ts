import type { ConversationWait, HeldWork } from '../../../shared/task-contracts'
import type { AgentState } from '../../../shared/agent-state-contracts'
import type { WorkflowAgent } from '../../../shared/runtime-ipc'
import { agentStateWords, scheduleHeld, somethingRunning } from '../../../shared/agent-state'
// Use the work table's wording rather than a second copy of its labels.
import { WORK_STATE_WORD } from './work-report'
import { planAwaitsAGoAhead } from './plan-mode'
import type { SessionRecord } from './session-record'
import type { RoutedAway, SubAgentCard, WorkflowRunCard } from './transcript'
import {
  type Needing,
  type AgentFacets,
  DOING_WORD,
  BEING_WORD,
  NEEDS_YOU,
  NEEDING_WORD,
  summonsAttention,
  needingFor,
} from './agent-state-parts/facets'
import { waitSummonsAPerson, standingOf, standingWord } from './agent-state-parts/standing'
import { parkedOnAnotherAnswer, sessionFacets } from './agent-state-parts/session-facets'

import { stateForRecord } from './record-state'
export { stateForRecord }
export {
  DOINGS,
  BEINGS,
  NEEDINGS,
  DOING_WORD,
  BEING_WORD,
  NEEDS_YOU,
  NEEDING_WORD,
  summonsAttention,
  needingFor,
} from './agent-state-parts/facets'
export type { Doing, Being, Needing, RailSays, AgentFacets } from './agent-state-parts/facets'
export {
  BEING_TOKEN,
  NEEDING_TOKEN,
  NEEDING_GLYPH,
  UNKNOWN_TOKEN,
  beingCondition,
  underlineFor,
  SIZES,
  PLATE_FLOOR,
  platePx,
  isDotOnly,
  needsMarkOf,
  priorityDotToken,
} from './agent-state-parts/plate'
export type { SizeName } from './agent-state-parts/plate'
export {
  STANDINGS,
  waitSummonsAPerson,
  standingOf,
  workLeftBehind,
  standingWord,
  plateWord,
  STANDING_LABEL,
  STANDING_TONE,
} from './agent-state-parts/standing'
export type { Standing } from './agent-state-parts/standing'
export {
  sessionDoing,
  parkedOnAnotherAnswer,
  activityLine,
  activityWords,
  sessionBeing,
  sessionFacets,
} from './agent-state-parts/session-facets'
export type { SessionFacetInput, ActivityLine } from './agent-state-parts/session-facets'

/**
 * Rendering rules for an agent's plate (doing, being, needing), kept together so tests
 * drive the same rules as components. StateBadge shows a document's lifecycle instead.
 */

export interface AccessibleNameInput extends AgentFacets {
  label?: string
  /** The name stands beside the picture, so the picture says only the state. */
  nameBeside?: boolean
  /** Counted by the caller; this module keeps no clock. */
  silentSeconds?: number
}

/**
 * The facets in words, never glyphs, e.g. "claude — thinking, silent 40s, needs you
 * (permission)". An absent facet is left out.
 */
export function accessibleName(input: AccessibleNameInput): string {
  // What it does on a server that can't be reached isn't known, so no doing is said.
  const parts = [
    input.disconnected
      ? agentStateWords({ is: 'disconnected' })
      : DOING_WORD[input.doing ?? 'unknown'],
  ]
  if (input.being) {
    parts.push(
      input.being === 'silent' && input.silentSeconds !== undefined
        ? `silent ${input.silentSeconds}s`
        : BEING_WORD[input.being],
    )
  }
  // Facets a sighted reader sees elsewhere are said here too. The needing goes last
  // because the listener acts on it.
  if (input.detached) parts.push('work still running')
  if (input.scheduled) parts.push('work scheduled')
  // A person's wait is not said twice: when a needing names it, the needing alone says it.
  if (
    input.waiting !== undefined &&
    !(waitSummonsAPerson(input.waiting) && summonsAttention(input.needing))
  ) {
    parts.push(waitSummonsAPerson(input.waiting) ? NEEDS_YOU : WORK_STATE_WORD[input.waiting])
  }
  if (input.owes !== undefined) parts.push('owes another agent an answer')
  const standing = standingOf(input)
  if (standing === 'stalled' || standing === 'answered') parts.push(standingWord(input))
  if (input.needing) parts.push(NEEDING_WORD[input.needing])
  const state = parts.join(', ')
  return input.nameBeside ? state : `${input.label ?? 'agent'} — ${state}`
}

/** Activity artwork may refine an active state, but cannot choose a different state family. */
export function facetsForRecord(
  record: Pick<SessionRecord, 'agentState'>,
  local: AgentFacets,
  /** The state the host's list holds, read while the host has published none for this record. */
  listed?: AgentState | null,
): AgentFacets {
  if (record.agentState === undefined) return local
  const being = local.being === undefined ? {} : { being: local.being }
  const state = stateForRecord(record, listed)
  if (state === undefined) return { ...being, doing: 'unknown' }
  const shown = facetsOfState(state, state.is === 'needs-you' ? local.needing : undefined)
  return {
    ...being,
    ...shown,
    ...(local.work === undefined ? {} : { work: local.work }),
    ...(shown.doing === 'working' &&
    local.doing !== undefined &&
    local.doing !== 'idle' &&
    local.doing !== 'unknown'
      ? { doing: local.doing }
      : {}),
    ...(local.needing === 'plan' ? { needing: local.needing } : {}),
  }
}

export function forAPerson(
  waiting: { readonly permissions: number; readonly questions: number },
  routedAway: RoutedAway | undefined,
): { permissions: number; questions: number } {
  return {
    permissions: waiting.permissions - (routedAway?.permissions ?? 0),
    questions: waiting.questions - (routedAway?.questions ?? 0),
  }
}

/**
 * One derivation of a conversation's plate, shared by the rail and the attention queue.
 * It reads `control` because these surfaces describe conversations that are not on screen.
 */
export function recordFacets(
  record: SessionRecord,
  /**
   * Optional: omitted means nothing was read, not that nothing is outstanding. Callers
   * narrow it with theWaitIn.
   */
  waiting?: ConversationWait,
  /** From theWorkIn on the same reading as `waiting`; optional for the same reason. */
  work?: HeldWork,
  /** Who waits on its answer (whoItOwesIn); optional for the same reason. */
  owes?: readonly [string, ...string[]],
  /** The state the host's list holds for it, read while the host has published none to this window. */
  listed?: AgentState | null,
): AgentFacets {
  // Count from control.pending, not by scanning transcript items, which every streaming
  // delta mutates. Cards routed to another conversation are subtracted.
  const yours = forAPerson(record.control.pending, record.control.routedAway)
  const needing = needingFor({
    permissions: yours.permissions,
    questions: yours.questions,
    planNeedsGoAhead: planAwaitsAGoAhead(record),
  })
  return facetsForRecord(
    record,
    sessionFacets({
      phase: record.phase,
      status: record.control.status,
      activity: record.control.activity,
      streaming: record.control.streamingId !== null,
      liveness: record.meta?.liveness.state ?? null,
      ...(needing ? { needing } : {}),
      parkedOnAnotherAnswer: parkedOnAnotherAnswer(yours, record.control.routedAway),
      // Background work and schedule read from `control`, so the rail can say them for
      // conversations that are not on screen.
      detached: somethingRunning(record.control.background),
      scheduled: scheduleHeld(record.control.schedule),
      // waiting, work and owes come from the host's reading. This window's fold holds only this
      // conversation's ledger, and a child's reply lands in the child's.
      ...(waiting ? { waiting } : {}),
      ...(work ? { work } : {}),
      ...(owes ? { owes } : {}),
    }),
    listed,
  )
}

/**
 * The plate for the host's state; agentStateWords words the details.
 */
export function facetsOfState(state: AgentState, needs?: Needing): AgentFacets {
  switch (state.is) {
    // The state says it needs a person and not for what: a caller that knows the kind gives it,
    // and without one no kind is claimed. The plate marks the wait on a person either way.
    case 'needs-you':
      return {
        doing: state.working === true ? 'working' : 'idle',
        waiting: 'waiting-on-a-person',
        ...(needs === undefined ? {} : { needing: needs }),
      }
    case 'disconnected':
      return { doing: 'idle', disconnected: true }
    case 'active':
      return { doing: 'working' }
    case 'waiting-on-an-answer':
      return { doing: 'idle', waiting: 'waiting-on-an-answer' }
    case 'owes-an-answer':
      return { doing: 'idle', owes: state.to }
    case 'in-the-background':
      return { doing: 'idle', detached: true }
    case 'scheduled':
      return { doing: 'idle', scheduled: true }
    case 'waiting-on-a-worker':
      return { doing: 'idle', waiting: 'waiting-on-a-worker' }
    case 'idle':
      return { doing: 'idle' }
  }
}

/**
 * Separate from subAgentFacets, which has no `queued`. No `needing` parameter: nothing ties
 * a permission request to a workflow agent. `run` is required because an agent still marked
 * running in a stopped run is drawn as unknown (workflowAgentStopped).
 */
export function workflowAgentFacets(
  agent: Pick<WorkflowAgent, 'state' | 'lastTool'>,
  run: Pick<WorkflowRunCard, 'running'>,
): AgentFacets {
  // Not corrected when the run is over: an agent that never got a slot never started.
  if (agent.state === 'queued') return { doing: 'unknown', being: 'unstarted' }
  if (agent.state !== 'running') return stoppedFacets(agent.state)
  if (workflowAgentStopped(agent, run)) return { doing: 'unknown' }
  return { doing: agent.lastTool ? 'tool' : 'working', being: 'live' }
}

/**
 * How a stopped run or agent ended. An interrupted sub-agent is over: the underline says so and
 * the row's own word says how. An unreported or unreadable ending is never rounded to done.
 */
function stoppedFacets(ending?: WorkflowAgent['state'] | SubAgentCard['outcome']): AgentFacets {
  if (ending === 'failed') return { doing: 'idle', being: 'errored' }
  return ending === 'done' || ending === 'completed' || ending === 'interrupted'
    ? { doing: 'idle', being: 'ended' }
    : { doing: 'unknown' }
}

/**
 * An agent still marked running in a run that is no longer running. Exported so the rest
 * of the row (tally, data-state, tool chip) agrees with the plate. The agent's own state
 * is left as the provider sent it.
 */
export function workflowAgentStopped(
  agent: Pick<WorkflowAgent, 'state'>,
  run: Pick<WorkflowRunCard, 'running'>,
): boolean {
  return agent.state === 'running' && !run.running
}

/** No `needing` parameter: a running workflow must not raise attention. */
export function workflowRunFacets(run: {
  running: boolean
  outcome?: 'completed' | 'failed' | 'unknown'
}): AgentFacets {
  // `unknown` and an absent outcome both mean over, and how is not known.
  return run.running ? { doing: 'working', being: 'live' } : stoppedFacets(run.outcome)
}

/**
 * An unreported ending is drawn as unknown with no underline. No `run` argument:
 * stopRunningSubAgents clears `running` at turn end, except agents still listed in the background.
 */
export function subAgentFacets(
  card: Pick<SubAgentCard, 'running' | 'outcome' | 'lastTool'>,
): AgentFacets {
  if (card.running) return { doing: card.lastTool ? 'tool' : 'working', being: 'live' }
  return stoppedFacets(card.outcome)
}
