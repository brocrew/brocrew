import { z, type ZodRawShape } from 'zod'
import type { RemoteLink } from '@brobot2/shared/remote-link'
import {
  beyondItsRailsOf,
  type AgentToolAnswer,
  type AgentToolDefinition,
  type AgentToolset,
} from '../agent-tools'
import { servedInput } from '../agent-mcp-server'
import { openAgentMcpHttp } from '../agent-mcp-http'

export interface RemoteTools {
  readonly server: string
  readonly instructions?: string
  readonly tools: readonly {
    name: string
    description: string
    /** As this Mac's MCP server lists it. */
    input: z.core.JSONSchema.JSONSchema
    beyondItsRails: AgentToolDefinition['beyondItsRails']
    classifiesArguments?: boolean
  }[]
}

/** Runs a BroCrew tool call that arrives from the server, around the tool itself. */
export type AroundToolCall = (
  name: string,
  args: Record<string, unknown>,
  run: (args: Record<string, unknown>) => Promise<AgentToolAnswer>,
) => Promise<AgentToolAnswer>

function callTool(
  tool: AgentToolDefinition,
  args: Record<string, unknown>,
  around?: AroundToolCall,
): Promise<AgentToolAnswer> {
  return around === undefined ? tool.call(args) : around(tool.name, args, (one) => tool.call(one))
}

/** The existing MCP endpoint, owned by the conversation on the app's machine. */
export function openOwnTools(tools: AgentToolset | undefined, around?: AroundToolCall) {
  if (tools === undefined || tools.tools.length === 0) return undefined
  let endpoint: ReturnType<typeof openAgentMcpHttp> | undefined
  return {
    async route() {
      endpoint ??= openAgentMcpHttp(tools, (tool, args) => callTool(tool, args, around))
      return (await endpoint).launch
    },
    dispose() {
      void endpoint?.then(
        (one) => one.close(),
        () => {},
      )
    },
  }
}

export type OwnTools = NonNullable<ReturnType<typeof openOwnTools>>

/** Arguments are parsed here, as this Mac's MCP server parses them for an agent on this Mac. */
export function offerTools(
  link: RemoteLink,
  key: string,
  tools: AgentToolset | undefined,
  around?: AroundToolCall,
): {
  offered: RemoteTools | undefined
  dispose(): void
} {
  if (!tools) return { offered: undefined, dispose() {} }
  const served = new Map(
    tools.tools.map((one) => [one.name, { tool: one, input: servedInput(one) }]),
  )
  const lookup = (name: string) => {
    const one = served.get(name)
    if (!one) throw new Error(`No such BroCrew tool: ${name}`)
    return one
  }
  const removeCheck = link.handle(`input:${key}`, async (raw) => {
    const { name, args } = raw as { name: string; args: unknown }
    const parsed = await lookup(name).input.safeParseAsync(args)
    return parsed.success ? [] : parsed.error.issues
  })
  const removeCall = link.handle(`tool:${key}`, async (raw) => {
    const { name, args } = raw as { name: string; args: unknown }
    const { tool, input } = lookup(name)
    const given = (await input.parseAsync(args)) as Record<string, unknown>
    return callTool(tool, given, around)
  })
  const removeClassify = link.handle(`classify:${key}`, (raw) => {
    const { name, args } = raw as { name: string; args: unknown }
    return beyondItsRailsOf(lookup(name).tool, args)
  })
  return {
    offered: {
      server: tools.server,
      instructions: tools.instructions,
      tools: [...served.values()].map(({ tool, input }) => ({
        name: tool.name,
        description: tool.description,
        // With the options this Mac's MCP server lists it with.
        input: z.toJSONSchema(input, { target: 'draft-07', io: 'input' }),
        beyondItsRails: tool.beyondItsRails,
        ...(tool.beyondItsRailsWhen ? { classifiesArguments: true } : {}),
      })),
    },
    dispose() {
      removeCheck()
      removeCall()
      removeClassify()
    },
  }
}

export const TOOL_INTERRUPTED = new Error('The BroCrew call was interrupted.')

/**
 * Each field is listed exactly as the Mac lists it and lets any value through to the Mac's check.
 * Whether it is required, before or after the parse, only shows.
 */
function advertised(input: z.core.JSONSchema.JSONSchema): ZodRawShape {
  const required = new Set(input.required)
  return Object.fromEntries(
    Object.entries(input.properties ?? {}).map(([name, listed]) => {
      const field = required.has(name)
        ? z.custom()
        : // The Mac's parse fills a listed default in, so the field is there after it.
          typeof listed === 'object' && 'default' in listed
          ? z.custom().default(undefined)
          : z.custom().optional()
      field._zod.toJSONSchema = () => structuredClone(listed)
      return [name, field]
    }),
  )
}

/** Checking, classification and execution stay with the same host handlers. */
export function toolsOnServer(
  link: RemoteLink,
  key: string,
  offered: RemoteTools | undefined,
  disconnected?: AbortSignal,
): AgentToolset | undefined {
  if (!offered) return undefined
  function askMac<T>(op: string, args: unknown): Promise<T> {
    return link.ask<T>(op, args, disconnected)
  }
  return {
    ...offered,
    tools: offered.tools.map((one) => ({
      ...one,
      input: advertised(one.input),
      inputIssues: (args) => askMac(`input:${key}`, { name: one.name, args }),
      ...(one.classifiesArguments
        ? {
            beyondItsRailsWhen: (args: Readonly<Record<string, unknown>>) =>
              askMac<AgentToolDefinition['beyondItsRails']>(`classify:${key}`, {
                name: one.name,
                args,
              }),
          }
        : {}),
      call: (args) => askMac(`tool:${key}`, { name: one.name, args }),
    })),
  }
}
