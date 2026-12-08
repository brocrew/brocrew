import { nativeRun, agentInput } from '../../native-run'
import type { RuntimeEvent } from '../../events'
import { readField, readString, truncate } from '../../wire-values'
import type { CollabAgentTool } from '../protocol/v2/CollabAgentTool'
import type { SubAgentActivityKind } from '../protocol/v2/SubAgentActivityKind'

/**
 * The birth of an agent Codex dispatched as the neutral `sub_agent` card. Only `item/started` reaches
 * here: `item/started` and `item/completed` carry a byte-identical item because a `subAgentActivity` is
 * an announcement, not a span, and `item/completed` does not mean the sub-agent finished (its ending
 * arrives on its own thread, in `sub-agents.ts`). `agentThreadId` is the child's real thread id and
 * correlates later `thread/status/changed` frames. `parentToolCallId` is the collab call that spawned
 * it, carried so the renderer can adopt an orphan card once a row with that id appears.
 */
export function subAgentBirth(item: Record<string, unknown>): RuntimeEvent | null {
  const agentId = readString(item, 'agentThreadId')
  // No identity, no card: a card that can never be updated or ended is worse than the `unknown`.
  if (!agentId) return null
  const activity = subAgentActivity(readString(item, 'kind') as SubAgentActivityKind)
  if (!activity) return null
  const parentToolCallId = readString(item, 'id')
  const kind = agentName(readString(item, 'agentPath'))
  return {
    type: 'sub_agent',
    run: nativeRun('agent', {
      input: agentInput(undefined, kind, readString(item, 'model')),
      ...(activity.phase === 'ended' ? { result: activity.outcome } : {}),
    }),
    agentId,
    // A real thread id with a rollout file of its own, unlike Claude's.
    idKind: 'thread',
    ...activity,
    ...(parentToolCallId ? { parentToolCallId } : {}),
    ...(kind ? { kind } : {}),
  }
}

/**
 * What one phase of a sub-agent's life contributes to its card. No `summary`: a child's words must be
 * owned by the card that says who is speaking, and a Codex card has no body for them yet.
 */
type SubAgentPhase = Pick<Extract<RuntimeEvent, { type: 'sub_agent' }>, 'phase' | 'outcome'>

/**
 * Codex's `SubAgentActivityKind` to the neutral phase, exhaustive over the generated union. `interacted`
 * is progress, not an ending; `interrupted` is an ending that is neither success nor the sub-agent's
 * fault, so it reports itself rather than becoming `failed`.
 */
function subAgentActivity(kind: SubAgentActivityKind): SubAgentPhase | null {
  switch (kind) {
    case 'started':
      return { phase: 'started' }
    case 'interacted':
      return { phase: 'progress' }
    case 'interrupted':
      return { phase: 'ended', outcome: 'interrupted' }
    // No `outcome`: the name says the child is done, not how it went. Its own `turn/completed` says that,
    // and an outcome here could overwrite a failed one.
    case 'completed':
      return { phase: 'ended' }
    default:
      return assertSubAgentKindExhaustive(kind)
  }
}

/** Compile-time exhaustiveness over `SubAgentActivityKind`; a runtime-novel kind is unreadable. */
function assertSubAgentKindExhaustive(kind: never): null {
  void kind
  return null
}

/**
 * `/root/workspace_mapper` to `workspace_mapper`, the name the model coined for the child. The leading
 * `/root/` is the primary agent and is dropped; the rest is kept as sent (`/root/a/b` reads `a/b`).
 * A path shaped otherwise is shown whole.
 */
function agentName(path: string): string {
  return path.startsWith('/root/') ? path.slice('/root/'.length) : path
}

/**
 * A `collab` row that says what it did: the operation (spawn, message, wait, close) and who it
 * concerns as a count, since `receiverThreadIds` and `agentsStates` are empty on captured items.
 */
export function collabSummary(item: Record<string, unknown>): string {
  const tool = readString(item, 'tool')
  const receivers = readField(item, 'receiverThreadIds')
  const count = Array.isArray(receivers) ? receivers.length : 0
  // "every agent" only for `wait`, the one broadcast; otherwise an empty list says only that the
  // provider named no agent.
  const who =
    count > 0
      ? `${count} agent${count === 1 ? '' : 's'}`
      : tool === 'wait'
        ? 'every agent'
        : 'an agent'
  // An unrecognized tool keeps its own name; only a missing one falls back to 'collab'.
  const operation = collabOperation(tool as CollabAgentTool, who) ?? tool ?? ''
  const head = operation || 'collab'
  const model = readString(item, 'model')
  const prompt = readString(item, 'prompt')
  const named = model ? `${head} · ${model}` : head
  return truncate(prompt ? `${named} — ${prompt}` : named)
}

/**
 * Codex's `CollabAgentTool` to a phrase, exhaustive over the generated union. `null` means unknown,
 * and the caller shows the raw name.
 */
function collabOperation(tool: CollabAgentTool, who: string): string | null {
  switch (tool) {
    case 'spawnAgent':
      return 'spawn an agent'
    case 'sendInput':
      return `send input to ${who}`
    case 'resumeAgent':
      return `resume ${who}`
    case 'wait':
      return `wait for ${who}`
    case 'closeAgent':
      return `close ${who}`
    case 'sendMessage':
      return `send a message to ${who}`
    case 'followupTask':
      return `give ${who} a follow-up task`
    case 'interruptAgent':
      return `interrupt ${who}`
    case 'listAgents':
      return 'list agents'
    default:
      return assertCollabToolExhaustive(tool)
  }
}

/** Compile-time exhaustiveness over `CollabAgentTool`; a runtime-novel tool keeps its own name. */
function assertCollabToolExhaustive(tool: never): null {
  void tool
  return null
}
