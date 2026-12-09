import type { RuntimeEvent } from '../events'

/**
 * Events that prove the main agent's model is running, for SessionMachine.noteProviderWork.
 * An allow-list, so a new event type is not work by default. An event with parentToolCallId
 * is a sub-agent's: a background one keeps calling tools after the turn ends, so counting
 * it would keep the session working over an idle main agent.
 */
const PROVIDER_WORK = new Set<RuntimeEvent['type']>([
  'assistant_delta',
  'assistant_message',
  'thinking',
  'tool_call',
  'tool_result',
])

export function isProviderWork(event: RuntimeEvent): boolean {
  if (!PROVIDER_WORK.has(event.type)) return false
  return !('parentToolCallId' in event) || event.parentToolCallId === undefined
}
