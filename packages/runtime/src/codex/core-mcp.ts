import { routeAtHost, type AgentToolAnswer } from '../agent-tools'
import { answerCodexToolCall } from './agent-tools'
import type { AgentMcpLaunch } from '../agent-mcp-http'
import { CORE_TOOL_WAIT_SECONDS } from './core-tool-deadline'
import { handleAgentToolCall, type AgentCallContext } from './runtime-parts/agent-tool-call'
import { isRecord, readString, requestKey } from '../wire-values'
import type { JsonValue } from './protocol/serde_json/JsonValue'

/**
 * Codex's check of each call to BroCrew's tools, bound to its current turn by the call's native
 * metadata. `perform` makes the call once the check lets it through.
 */
function codexToolCheck(
  context: AgentCallContext,
  thread: () => string | null,
  spend: (id: string) => void,
) {
  return async (
    name: string,
    args: Record<string, unknown>,
    extra: { meta: unknown; signal: AbortSignal | undefined },
    perform: () => Promise<AgentToolAnswer>,
  ): Promise<AgentToolAnswer> => {
    const metadata = isRecord(extra.meta) ? extra.meta : {}
    const at = metadata['x-codex-turn-metadata']
    const callId = readString(metadata, 'callId')
    const turn = context.turn()
    if (
      !callId ||
      !isRecord(at) ||
      context.isShuttingDown() ||
      turn === null ||
      readString(at, 'thread_id') !== thread() ||
      !turn.providerTurnId ||
      readString(at, 'turn_id') !== turn.providerTurnId
    )
      return { text: 'this session cannot take tool calls right now' }
    const id = `mcp:${callId}`
    const key = requestKey(id)
    if (context.states.has(key)) return { text: 'this session cannot take tool calls right now' }
    context.states.set(key, { phase: 'claimed', rawId: id, kind: { kind: 'agentTool' } })
    let answer: AgentToolAnswer | undefined
    let executed = false
    let response: unknown
    const running = handleAgentToolCall(
      context,
      id,
      {
        threadId: thread(),
        turnId: turn.providerTurnId,
        callId,
        namespace: context.tools?.server,
        tool: name,
        arguments: args,
      },
      {
        reply: (value) => {
          spend(id)
          response = value
        },
        signal: extra.signal,
        execute: (offered, call, completed) => {
          executed = true
          return answerCodexToolCall(
            offered && {
              ...offered,
              tools: offered.tools.map((one) =>
                one.name === name ? { ...one, call: perform } : one,
              ),
            },
            call,
            (value) => {
              answer = value
              completed?.(value)
            },
          )
        },
      },
    )
    context.track(running)
    await running
    if (answer !== undefined) return answer
    const items =
      isRecord(response) && Array.isArray(response['contentItems']) ? response['contentItems'] : []
    const text = items.map((item) => readString(item, 'text')).join('\n')
    if (executed && isRecord(response) && response['success'] === false) {
      const prefix = `${name} failed: `
      throw new Error(text.startsWith(prefix) ? text.slice(prefix.length) : text)
    }
    return { text }
  }
}

/**
 * Where Codex reaches BroCrew's tools, with its check of each call: at its host's route, where the
 * endpoint on the app's machine asks the host's check before it runs a tool.
 */
export async function openCodexCoreMcp(
  context: AgentCallContext,
  thread: () => string | null,
  spend: (id: string) => void,
): Promise<AgentMcpLaunch | undefined> {
  const tools = context.tools
  if (tools === undefined || tools.tools.length === 0) return undefined
  const check = codexToolCheck(context, thread, spend)
  const url = await routeAtHost(tools, (call, run) => check(call.name, call.arguments, call, run))
  return { name: tools.server, url }
}

// Native approval passes through only this owned transport; the app floor still decides each call.
export function withCodexCoreMcp(
  overlay: { [key: string]: JsonValue | undefined },
  launch: AgentMcpLaunch | undefined,
  names: readonly string[],
): { [key: string]: JsonValue | undefined } {
  if (launch === undefined) return overlay
  const previous = isRecord(overlay['mcp_servers']) ? overlay['mcp_servers'] : {}
  return {
    ...overlay,
    mcp_servers: {
      ...previous,
      [launch.name]: {
        url: launch.url,
        required: true,
        tool_timeout_sec: CORE_TOOL_WAIT_SECONDS,
        tools: Object.fromEntries(names.map((name) => [name, { approval_mode: 'approve' }])),
      },
    } as JsonValue,
  }
}
