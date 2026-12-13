import { z, type ZodRawShape } from 'zod'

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

/**
 * What calling a verb does beyond what its rails check. Each adapter's permission floor
 * reads it and decides whether to ask a person. Required, so a new verb cannot skip it.
 */
export const BEYOND_ITS_RAILS = [
  /** Reads or writes only this app's own state, behind its rails. */
  'nothing-its-rails-do-not-cover',
  /** A process, a provider or a spend outside this app, which the app cannot take back. */
  'it-starts-something-outside-this-app',
  'it-destroys-work-in-flight',
] as const

export type BeyondItsRails = (typeof BEYOND_ITS_RAILS)[number]

export interface AgentToolDefinition {
  /** Unqualified; the model sees it as mcp__<server>__<tool>. */
  readonly name: string
  readonly description: string
  /** See BEYOND_ITS_RAILS; required so every verb is classified. */
  readonly beyondItsRails: BeyondItsRails
  /** For a verb some of whose calls do more than its word says: the word for the call with these arguments. */
  readonly beyondItsRailsWhen?: (
    args: Readonly<Record<string, unknown>>,
  ) => BeyondItsRails | Promise<BeyondItsRails>
  readonly input: ZodRawShape
  /** Missing declared fields reach this tool's own validator, with its typed schema still advertised. */
  readonly handlerOwnsMissingInput?: boolean
  /**
   * Set when the arguments are checked where the tool runs, as a server agent's are on this Mac:
   * the issues its parse there found, none when they pass. The input then only advertises.
   */
  readonly inputIssues?: (args: unknown) => Promise<readonly z.core.$ZodRawIssue[]>
  /** Must not throw; see AgentToolAnswer. */
  readonly call: (args: Record<string, unknown>) => Promise<AgentToolAnswer>
}

/** What this call does that its rails do not cover: the tool's word, unless its arguments say more. */
export function beyondItsRailsOf(
  tool: AgentToolDefinition,
  args: unknown,
): BeyondItsRails | Promise<BeyondItsRails> {
  if (tool.beyondItsRailsWhen === undefined) return tool.beyondItsRails
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return tool.beyondItsRails
  return tool.beyondItsRailsWhen(args as Readonly<Record<string, unknown>>)
}

/** One `tools/call` a provider's client made at its host's route to a toolset. */
export interface HostedToolCall {
  readonly name: string
  readonly arguments: Record<string, unknown>
  /** The request's `_meta`, as the provider sent it. */
  readonly meta: unknown
  /** Aborted when the provider gives the call up, or its host's link to the app is lost. */
  readonly signal: AbortSignal
}

/** A `tools/call` result, as the toolset's endpoint on the app's machine answered it. */
export interface HostedToolResult {
  readonly content: readonly unknown[]
  readonly isError?: boolean
  readonly _meta?: Record<string, unknown>
}

/**
 * A provider's own check of each call to its toolset, run at its host before the call crosses to
 * the app's machine. `run` makes the call; what the check returns is what the provider is told.
 */
export type HostedToolCheck = (
  call: HostedToolCall,
  run: () => Promise<HostedToolResult>,
) => Promise<HostedToolResult>

/**
 * The endpoint did not know the session a call came on, so the call was not run: its reply goes
 * back as it came, and the call may be made again.
 */
export class HostedCallNotMade extends Error {
  constructor(
    readonly status: number,
    readonly headers: Record<string, string | string[]>,
    readonly body: Buffer,
  ) {
    super('The call was not made.')
  }
}

export interface AgentToolset {
  /** Part of every tool name the model sees; renaming it renames every tool. */
  readonly server: string
  /** Sent as the MCP server's instructions on both providers. */
  readonly instructions?: string
  /**
   * The host's proxy route to this toolset's endpoint on the app's machine. A provider that
   * checks each call itself gives its check, and the host runs it before it forwards a call.
   */
  readonly atHost?: (check?: HostedToolCheck) => Promise<string>
  readonly tools: readonly AgentToolDefinition[]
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
