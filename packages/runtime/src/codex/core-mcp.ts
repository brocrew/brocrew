import { HostedCallNotMade, type AgentToolAnswer, type HostedToolResult } from '../agent-tools'
import { answerCodexToolCall } from './agent-tools'
import { openAgentMcpHttp, type AgentMcpLaunch } from '../agent-mcp-http'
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
    let notMade: HostedCallNotMade | undefined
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
          const performed = async () => {
            try {
              return await perform()
            } catch (error) {
              if (error instanceof HostedCallNotMade) notMade = error
              throw error
            }
          }
          return answerCodexToolCall(
            offered && {
              ...offered,
              tools: offered.tools.map((one) =>
                one.name === name ? { ...one, call: performed } : one,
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
    if (notMade !== undefined) {
      // The endpoint did not know its session, so the call was not run: it may be made again.
      context.states.delete(key)
      context.calls()?.consume(callId, turn.providerTurnId, () => undefined)
      throw notMade
    }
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

const textOf = (result: HostedToolResult): string =>
  result.content.map((item) => readString(item, 'text')).join('\n')

/**
 * Where Codex reaches BroCrew's tools, with its check of each call: at its host's route when the
 * toolset has one, where the host runs the check before the call crosses to the app's machine, and
 * otherwise at an endpoint of its own.
 */
export async function openCodexCoreMcp(
  context: AgentCallContext,
  thread: () => string | null,
  spend: (id: string) => void,
) {
  const tools = context.tools
  if (tools === undefined || tools.tools.length === 0) return undefined
  const check = codexToolCheck(context, thread, spend)
  if (tools.atHost === undefined)
    return openAgentMcpHttp(tools, (tool, args, extra) =>
      check(
        tool.name,
        args,
        {
          meta: isRecord(extra) ? extra['_meta'] : undefined,
          signal: isRecord(extra) ? (extra['signal'] as AbortSignal | undefined) : undefined,
        },
        () => tool.call(args),
      ),
    )
  const url = await tools.atHost(async (call, run) => {
    let result: HostedToolResult | undefined
    try {
      const answer = await check(call.name, call.arguments, call, async () => {
        result = await run()
        const text = textOf(result)
        if (result.isError === true) throw new Error(text)
        // The receipt of a sent message comes back in the result's metadata.
        return { text, structured: result._meta }
      })
      return result ?? { content: [{ type: 'text', text: answer.text }] }
    } catch (error) {
      // A call that failed on the app's machine says so in its own words.
      if (result !== undefined) return result
      if (error instanceof HostedCallNotMade) throw error
      const said = error instanceof Error ? error.message : String(error)
      return { content: [{ type: 'text', text: `${call.name} failed: ${said}` }], isError: true }
    }
  })
  return { launch: { name: tools.server, url }, close: async () => {}, noteStartup() {} }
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
