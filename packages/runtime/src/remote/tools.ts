import { randomUUID } from 'node:crypto'
import { z, type ZodRawShape } from 'zod'
import type { RemoteLink } from '@brobot2/shared/remote-link'
import {
  beyondItsRailsOf,
  type AgentToolAnswer,
  type HostedToolCheck,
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

/** What the host's check answers a call: run the tool, or what its provider is told. */
export interface CheckedAtTheHost {
  readonly run?: true
  readonly answer?: AgentToolAnswer
  readonly error?: string
}

const saidOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/**
 * The check a provider handed its host, asked over the link before a tool runs on this machine and
 * told what the tool answered. A link lost meanwhile answers the call as interrupted.
 */
export function checkAtTheHost(link: RemoteLink, key: string): HostedToolCheck {
  return async (call, run) => {
    // Its provider gave the call up before it got here: there is nothing to ask or to run.
    if (call.signal.aborted) return { text: TOOL_INTERRUPTED.message }
    const id = randomUUID()
    const gone = () => link.tell('turn.tool-gone', { key, id })
    call.signal.addEventListener('abort', gone, { once: true })
    let told: CheckedAtTheHost
    try {
      const { name, arguments: given, meta } = call
      told = await link.ask<CheckedAtTheHost>('turn.tool', {
        key,
        id,
        name,
        arguments: given,
        meta,
      })
      if (told.run === true) {
        // Given up while its host was deciding: the tool does not start, and its host is told.
        const ran = call.signal.aborted
          ? { error: TOOL_INTERRUPTED.message }
          : await run().then(
              (answer) => ({ answer }),
              (error: unknown) => ({ error: saidOf(error) }),
            )
        told = await link.ask<CheckedAtTheHost>('turn.ran', { key, id, ...ran })
      }
    } catch {
      return { text: TOOL_INTERRUPTED.message }
    } finally {
      call.signal.removeEventListener('abort', gone)
    }
    if (told.answer === undefined) throw new Error(told.error)
    return told.answer
  }
}

/** The existing MCP endpoint, owned by the conversation on the app's machine. */
export function openOwnTools(tools: AgentToolset | undefined, around?: AroundToolCall) {
  if (tools === undefined || tools.tools.length === 0) return undefined
  let endpoint: ReturnType<typeof openAgentMcpHttp> | undefined
  const own = {
    /** Asked before each tool runs, while the host's route was handed a check by its provider. */
    check: undefined as HostedToolCheck | undefined,
    async route() {
      endpoint ??= openAgentMcpHttp(tools, (tool, args, extra) => {
        const run = () => callTool(tool, args, around)
        if (own.check === undefined) return run()
        const { _meta: meta, signal } = extra as { _meta?: unknown; signal: AbortSignal }
        return own.check({ name: tool.name, arguments: args, meta, signal }, run)
      })
      return (await endpoint).launch
    },
    dispose() {
      void endpoint?.then(
        (one) => one.close(),
        () => {},
      )
    },
  }
  return own
}

export type OwnTools = NonNullable<ReturnType<typeof openOwnTools>>

/** What a host asks of the app about its tools, apart from the calls its proxy forwards. */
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
  // Asked only by a host of a build from before the tools moved to its route, which may still be
  // running a conversation this app meets again: it has the arguments checked here first.
  const removeCheck = link.handle(`input:${key}`, async (raw) => {
    const { name, args } = raw as { name: string; args: unknown }
    const parsed = await lookup(name).input.safeParseAsync(args)
    return parsed.success ? [] : parsed.error.issues
  })
  // A Codex thread from before its tools moved to the host's route still calls them as dynamic
  // tools: its host checks such a call and asks for the tool to be run here. The ask keeps the
  // name every host has used for it.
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

/** Classification, and the run of an old thread's dynamic call, stay with the app's handlers. */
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
      ...(one.classifiesArguments
        ? {
            beyondItsRailsWhen: (args: Readonly<Record<string, unknown>>) =>
              askMac<AgentToolDefinition['beyondItsRails']>(`classify:${key}`, {
                name: one.name,
                args,
              }),
          }
        : {}),
      // Reached only by a dynamic tool call of a Codex thread older than the host's route.
      call: (args) => askMac(`tool:${key}`, { name: one.name, args }),
    })),
  }
}
