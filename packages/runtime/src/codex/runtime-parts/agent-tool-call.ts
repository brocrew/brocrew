import type { AgentToolAnswer, AgentToolset } from '../../agent-tools'
import type { MessageActCalls } from '../../message-act'
import { answerCodexToolCall } from '../agent-tools'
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
  options: {
    reply?: (value: unknown) => void
    signal?: AbortSignal
    execute?: typeof answerCodexToolCall
  } = {},
): Promise<void> {
  const { signal } = options
  const reply = options.reply ?? ((value) => context.respond(id, value))
  const execute = options.execute ?? answerCodexToolCall
  if (context.isShuttingDown() || signal?.aborted) {
    reply(safeRefusal({ kind: 'agentTool' }))
    return
  }
  const call = codexToolCall(params)
  if (call === null) {
    reply(safeRefusal({ kind: 'agentTool' }))
    return
  }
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
  reply(await execute(context.tools, call, completed))
}
