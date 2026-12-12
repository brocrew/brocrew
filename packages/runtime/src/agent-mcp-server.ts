import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z, type ZodRawShape } from 'zod'
import {
  agentToolHandlerObject,
  type AgentToolset,
  type AgentToolDefinition,
  type AgentToolAnswer,
} from './agent-tools'
import { messageActMetadata } from './message-act'

export type AgentMcpDispatch = (
  tool: AgentToolDefinition,
  args: Record<string, unknown>,
  extra: unknown,
) => Promise<AgentToolAnswer>

// Both providers serve the same schemas, handlers and receipt metadata.
export function createAgentMcpServer(
  toolset: AgentToolset,
  dispatch: AgentMcpDispatch = (one, args) => one.call(args),
) {
  return createSdkMcpServer({
    name: toolset.server,
    ...(toolset.instructions === undefined ? {} : { instructions: toolset.instructions }),
    tools: toolset.tools.map((one) =>
      tool(
        one.name,
        one.description,
        // The SDK types inputSchema as a raw shape, but a schema instance passes through unchanged.
        servedInput(one) as unknown as ZodRawShape,
        async (args, extra) => {
          // A refusal is an ordinary answer without isError. Only message_agent answers carry the
          // receipt _meta.
          try {
            const answer = await dispatch(one, args as Record<string, unknown>, extra)
            const metadata =
              one.name === 'message_agent' ? messageActMetadata(answer.structured) : undefined
            return {
              content: [{ type: 'text' as const, text: answer.text }],
              ...(metadata === undefined ? {} : { _meta: metadata }),
            }
          } catch (error) {
            return {
              content: [
                {
                  type: 'text' as const,
                  text: `${one.name} failed: ${error instanceof Error ? error.message : String(error)}`,
                },
              ],
              isError: true,
            }
          }
        },
      ),
    ),
  })
}

/**
 * The schema the MCP server lists and parses a tool's arguments with. Loose so the parse keeps
 * unknown keys and the handler can refuse them by name.
 */
export function servedInput(one: AgentToolDefinition): z.ZodType<unknown> {
  const shape = one.input
  const loose =
    one.inputIssues !== undefined
      ? checkedWhereItRuns(shape, one.inputIssues)
      : one.handlerOwnsMissingInput === true
        ? agentToolHandlerObject(shape)
        : z.looseObject(shape)
  if (loose._zod.def.type !== 'object') {
    // The SDK only accepts a def of type object or with a shape; without this alias tools/list
    // advertises an empty schema. The catch still does the parsing.
    Object.defineProperty(loose._zod.def, 'shape', { value: shape })
  }
  // The SDK copies descriptions by walking Object.values(inputSchema), which sees no field of a
  // schema object. These numbered enumerable references expose the same nested schemas to that
  // walk without adding a parsed or advertised argument.
  let index = 0
  const registered = new Set<object>()
  const containers = new Set<object>()
  const registerReachable = (candidate: unknown): void => {
    if (Array.isArray(candidate)) {
      if (containers.has(candidate)) return
      containers.add(candidate)
      for (const member of candidate) registerReachable(member)
      return
    }
    if (typeof candidate !== 'object' || candidate === null) return
    const possible = candidate as {
      readonly _zod?: { readonly def?: unknown }
      readonly safeParse?: unknown
    }
    // A Zod schema has `safeParse`; internal checks can also carry `_zod` and must not be handed
    // to the SDK registry as if they were input schemas.
    if (typeof possible.safeParse === 'function') {
      if (registered.has(candidate)) return
      registered.add(candidate)
      Object.defineProperty(loose, `__brobot_argument_${String(index)}`, {
        value: candidate,
        enumerable: true,
      })
      index += 1
      registerReachable(possible._zod?.def)
      return
    }
    if (containers.has(candidate)) return
    containers.add(candidate)
    for (const member of Object.values(candidate)) registerReachable(member)
  }
  for (const child of Object.values(shape)) registerReachable(child)
  return loose
}

/**
 * Lists the fields as advertised and lets every argument through as sent to the check where the
 * tool runs, which answers with the issues that parse found.
 */
function checkedWhereItRuns(
  shape: ZodRawShape,
  issuesOf: NonNullable<AgentToolDefinition['inputIssues']>,
): z.ZodType<unknown> {
  return (
    z
      .looseObject(shape)
      // JSON Schema conversion asks for a static fallback; no default is advertised.
      .catch((failure) => (failure === undefined ? undefined : failure.input) as never)
      .check(async (payload) => {
        for (const issue of await issuesOf(payload.value)) payload.issues.push(issue)
      })
  )
}
