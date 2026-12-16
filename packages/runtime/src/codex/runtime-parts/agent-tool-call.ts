import type { AgentToolAnswer, AgentToolset } from '../../agent-tools'
import type { MessageActCalls } from '../../message-act'
import {
  codexToolResponse,
  runCodexToolCall,
  type CodexToolCall,
  type CodexToolResult,
} from '../agent-tools'
import { codexToolCall, safeRefusal, type RequestState } from './server-requests'
import type { CodexTurn } from './turn-state'
import { requestKey } from '../../wire-values'

export interface AgentCallContext {
  readonly tools: AgentToolset | undefined
  readonly states: Map<string, RequestState>
  isShuttingDown(): boolean
  turn(): CodexTurn | null
  calls(): MessageActCalls | undefined
  respond(id: string | number, value: unknown): void
  track(task: Promise<void>): void
}

// Legacy dynamic calls and the owned MCP endpoint run a call here. No call asks a person first, in
// either mode: a tool of the toolset is gated by its own rails, and any other name is refused.
export async function handleAgentToolCall(
  context: AgentCallContext,
  id: string | number,
  params: unknown,
): Promise<void> {
  const call = codexToolCall(params)
  const result = call === null ? null : await runAgentToolCall(context, id, call)
  context.respond(
    id,
    result === null ? safeRefusal({ kind: 'agentTool' }) : codexToolResponse(result),
  )
}

export async function runAgentToolCall(
  context: AgentCallContext,
  id: string | number,
  call: CodexToolCall,
  options: { signal?: AbortSignal; perform?: () => Promise<AgentToolAnswer> } = {},
): Promise<CodexToolResult | null> {
  if (context.isShuttingDown() || options.signal?.aborted) return null
  const turn = context.turn()
  const calls = context.calls()
  const callId = call.callId ?? ''
  const owned =
    call.tool === 'message_agent' &&
    context.tools?.tools.some((one) => one.name === call.tool) === true &&
    (call.namespace === null || call.namespace === context.tools.server)
  const messageClaim = calls?.claim(callId, turn?.providerTurnId ?? '', owned)
  const state = context.states.get(requestKey(id))
  if (state?.phase === 'claimed' && messageClaim !== undefined) state.messageCallId = callId
  const completed = (answer: AgentToolAnswer): void => {
    if (context.isShuttingDown() || context.turn() !== turn) return
    calls?.remember(callId, messageClaim, answer.structured)
  }
  return runCodexToolCall(context.tools, call, completed, options.perform)
}
