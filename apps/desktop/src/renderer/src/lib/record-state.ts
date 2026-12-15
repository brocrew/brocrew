import type { AgentState } from '../../../shared/agent-state-contracts'
import type { SessionRecord } from './session-record'

/**
 * A conversation's state is only what the host said of it; before one arrives it is unknown (501).
 * No window-side derivation stands in: every live record is seeded from the host, a recorded page
 * reads its listed row, and a live record the host has not yet published a state for (`null`)
 * reads the state the host's list holds for it, which is the one the phone draws.
 */
export function stateForRecord(
  record: Pick<SessionRecord, 'agentState'>,
  listed?: AgentState | null,
): AgentState | undefined {
  if (record.agentState === null) return listed ?? undefined
  return record.agentState ?? undefined
}
