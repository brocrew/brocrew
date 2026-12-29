import { z, type ZodRawShape } from 'zod'
import { isRecord } from './wire-values'

/**
 * Provider-neutral toolset. Both providers take it from the same loopback HTTP MCP endpoint.
 */

/**
 * Handlers answer a refusal as a normal answer, not by throwing: a thrown error reaches
 * the model as a broken tool, not as a refusal it can act on.
 */
export interface AgentToolAnswer {
  readonly text: string
  /** Not model content. App-side consumers read it, e.g. message_agent receipts. */
  readonly structured?: Readonly<Record<string, unknown>>
}

export interface AgentToolDefinition {
  /** Unqualified; the model sees it as mcp__<server>__<tool>. */
  readonly name: string
  readonly description: string
  readonly input: ZodRawShape
  /** Missing declared fields reach this tool's own validator, with its typed schema still advertised. */
  readonly handlerOwnsMissingInput?: boolean
  /** In front of the model from the start, where a provider otherwise has it look a tool up first. */
  readonly readyFromTheStart?: boolean
  /** Must not throw; see AgentToolAnswer. */
  readonly call: (args: Record<string, unknown>) => Promise<AgentToolAnswer>
}

/** The argument fields a BroCrew tool names files in. */
export const TOOL_PATH_LISTS = ['resources', 'resource_paths', 'inputs'] as const
export const TOOL_PATH_FIELDS = ['result_document', 'recording'] as const

/** The files a call to a BroCrew tool names, as it names them. */
export function filesNamedIn(args: Readonly<Record<string, unknown>>): string[] {
  const assets = Array.isArray(args['assets']) ? (args['assets'] as unknown[]) : []
  const named = [
    ...assets.map((asset) => (isRecord(asset) ? asset['path'] : undefined)),
    ...TOOL_PATH_LISTS.flatMap((field) => args[field]),
    ...TOOL_PATH_FIELDS.map((field) => args[field]),
  ]
  return [...new Set(named.filter((one) => typeof one === 'string'))]
}

/** A call to one of a toolset's tools, as its endpoint on the app's machine is about to run it. */
interface HostedToolCall {
  readonly name: string
  /** As the endpoint parsed them. */
  readonly arguments: Record<string, unknown>
  /** The call's `_meta`, as the provider sent it. */
  readonly meta: unknown
  /** Aborted when the provider gives the call up, or its host's link to the app is lost. */
  readonly signal: AbortSignal
}

/**
 * A provider's own check of each call to its toolset, run at its host before the tool runs on the
 * app's machine. `run` runs the tool; what the check returns is what the provider is told.
 */
export type HostedToolCheck = (
  call: HostedToolCall,
  run: () => Promise<AgentToolAnswer>,
) => Promise<AgentToolAnswer>

export interface AgentToolset {
  /** Part of every tool name the model sees; renaming it renames every tool. */
  readonly server: string
  /** Sent as the MCP server's instructions on both providers. */
  readonly instructions?: string
  /**
   * The host's proxy route to this toolset's endpoint on the app's machine. A provider that
   * checks each call itself gives its check: the endpoint asks the host before it runs a tool.
   */
  readonly atHost?: (check?: HostedToolCheck) => Promise<string>
  /**
   * No call to one of these asks a person first, on either provider and in either mode: each
   * tool's own rails are its whole gate. A file it hands over is the exception: Claude asks for it
   * where reading it would ask. Every other tool keeps its provider's own asking.
   */
  readonly tools: readonly AgentToolDefinition[]
}

/** Where a provider reaches this toolset: its host's route, the only address the tools have. */
export function routeAtHost(toolset: AgentToolset, check?: HostedToolCheck): Promise<string> {
  if (toolset.atHost === undefined)
    throw new Error(`A runtime with no host has no route to ${toolset.server}`)
  return toolset.atHost(check)
}

/**
 * Advertises the members as an enum, but an unknown word passes through the catch so the
 * handler answers with its own refusal; a plain z.enum lets Claude's MCP SDK reject it first.
 * Output is typed unknown. Zod's JSON Schema conversion calls the catch with undefined;
 * returning undefined keeps a default out of the schema.
 */
export function agentToolStringEnum<const Members extends readonly [string, ...string[]]>(
  members: Members,
): z.ZodType<unknown> {
  const schema = z
    .enum(members)
    // Zod types a catch fallback as the successful output even though it returns that fallback at
    // runtime. Keep that unavoidable cast inside this helper; the exported type below is honest.
    .catch((failure) => (failure === undefined ? undefined : failure.input) as Members[number])
    .nonoptional()
  return schema as z.ZodType<unknown>
}

const MISSING_TOOL_ARGUMENT = Symbol('missing tool argument')
const REQUIRED_HANDLER_FIELDS = new WeakSet<z.core.$ZodType>()

/**
 * Zod hands the catch its parsed object, not the raw input; this sets each absent
 * required field to the private missing token.
 */
export function agentToolHandlerObject(shape: ZodRawShape): z.ZodType<unknown> {
  const advertised = z.looseObject(shape)
  return advertised.catch((failure) => {
    // JSON Schema conversion asks for a static fallback; no default is advertised.
    if (failure === undefined) return undefined as never
    const raw = failure.input
    const request: Record<string, unknown> =
      typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? { ...raw } : {}
    for (const [field, schema] of Object.entries(shape)) {
      if (
        !Object.hasOwn(request, field) &&
        (REQUIRED_HANDLER_FIELDS.has(schema) || !z.core.safeParse(schema, undefined).success)
      ) {
        request[field] = MISSING_TOOL_ARGUMENT
      }
    }
    return request
  })
}

/** Preserve advertised field types while handing malformed values to the app's validator. */
export function agentToolHandlerInput(schema: z.core.$ZodType): z.ZodType<unknown> {
  const caught = z.catch(schema, (failure: z.core.$ZodCatchCtx | undefined) =>
    failure === undefined
      ? undefined
      : failure.input === undefined
        ? MISSING_TOOL_ARGUMENT
        : failure.input,
  )
  const optional = z.core.safeParse(schema, undefined).success
  const input = optional ? caught : caught.nonoptional()
  const description = z.globalRegistry.get(schema)?.description
  const described = description === undefined ? input : input.describe(description)
  if (!optional) REQUIRED_HANDLER_FIELDS.add(described)
  return described
}

/** The private missing token is not a value a JSON caller can supply. */
export function toolArgumentsAtHandler(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(args).map(([key, value]) => [
      key,
      value === MISSING_TOOL_ARGUMENT ? undefined : value,
    ]),
  )
}
