import { z, type ZodRawShape } from 'zod'
import type { ToolNaming } from '@brobot2/shared/tool-naming'
import type { AgentToolset } from './agent-tools'
import { isPlainRecord, clip } from './wire-values'

export { qualify as qualifyWith, splitQualified } from '@brobot2/shared/tool-naming'
export type { ToolNaming } from '@brobot2/shared/tool-naming'

/**
 * Declared is what the app offered; published is what the provider reported. Neither
 * stands in for the other. Codex reports published: null.
 */

export interface ToolParameter {
  readonly name: string
  /**
   * JSON Schema type word. Unions and enum members are joined with ' | '; 'unknown' if unreadable.
   */
  readonly type: string
  readonly required: boolean
  readonly description?: string
}

export interface DeclaredTool {
  /** Unqualified. Compare with a published name via qualifyWith(naming, server, name). */
  readonly name: string
  readonly description: string
  readonly parameters: readonly ToolParameter[]
}

export interface DeclaredToolset {
  readonly server: string
  readonly instructions?: string
  readonly tools: readonly DeclaredTool[]
}

/** `status` is the provider's own word, not a union, so an unfamiliar word still parses. */
export interface PublishedServer {
  readonly name: string
  readonly status: string
  readonly connectionKind?: string
}

export interface PublishedInventory {
  /** Verbatim and provider-qualified; built-ins and MCP tools in one list. */
  readonly tools: readonly string[]
  readonly servers: readonly PublishedServer[]
}

/** Tools past the cap are counted in `dropped`. */
export const MAX_DECLARED_TOOLS = 100

export const MAX_PUBLISHED_TOOLS = 400

export const MAX_PUBLISHED_SERVERS = 50

export const MAX_TOOL_PARAMETERS = 40

/** Longer names are dropped, not clipped, because a clipped name joins to nothing. */
export const MAX_TOOL_NAME = 200

/** Includes clip's ellipsis. Only the inventory row is clipped; the model gets the full text. */
export const MAX_TOOL_TEXT = 500

/** Generous, so an unfamiliar status word fits; boundInventory clips longer ones. */
export const MAX_STATUS_WORD = 60

/**
 * Mutable arrays: the event type is inferred from its zod schema, and z.array infers
 * mutable arrays, so adapters can emit this directly.
 */
export interface ToolInventoryPayload {
  naming: { prefix: string; separator: string }
  declared: {
    server: string
    instructions?: string
    tools: {
      name: string
      description: string
      parameters: { name: string; type: string; required: boolean; description?: string }[]
    }[]
  } | null
  published: {
    tools: string[]
    servers: { name: string; status: string; connectionKind?: string }[]
  } | null
  dropped: number
}

/**
 * Shared by both adapters so their payloads fit the event schema. `dropped` sums declared
 * tools, published tools and published servers.
 */
export function boundInventory(sent: {
  readonly naming: ToolNaming
  readonly declared: DeclaredToolset | null
  readonly published: PublishedInventory | null
}): ToolInventoryPayload {
  let dropped = 0

  let declared: ToolInventoryPayload['declared'] = null
  if (sent.declared !== null) {
    const tools = sent.declared.tools
      .filter((tool) => usableName(tool.name))
      .slice(0, MAX_DECLARED_TOOLS)
      .map((tool) => ({
        name: tool.name,
        description: clip(tool.description, MAX_TOOL_TEXT),
        parameters: tool.parameters
          .filter((parameter) => usableName(parameter.name))
          .slice(0, MAX_TOOL_PARAMETERS)
          .map((parameter) => ({
            name: parameter.name,
            type: clip(parameter.type, MAX_TOOL_NAME),
            required: parameter.required,
            ...(parameter.description
              ? { description: clip(parameter.description, MAX_TOOL_TEXT) }
              : {}),
          })),
      }))
    dropped += sent.declared.tools.length - tools.length
    declared = {
      server: sent.declared.server,
      ...(sent.declared.instructions
        ? { instructions: clip(sent.declared.instructions, MAX_TOOL_TEXT) }
        : {}),
      tools,
    }
  }

  let published: ToolInventoryPayload['published'] = null
  if (sent.published !== null) {
    const tools = sent.published.tools.filter(usableName).slice(0, MAX_PUBLISHED_TOOLS)
    const servers = sent.published.servers
      .filter((server) => usableName(server.name))
      .slice(0, MAX_PUBLISHED_SERVERS)
      .map((server) => ({
        name: server.name,
        status: clip(server.status, MAX_STATUS_WORD),
        ...(server.connectionKind === undefined
          ? {}
          : { connectionKind: clip(server.connectionKind, MAX_STATUS_WORD) }),
      }))
    dropped += sent.published.tools.length - tools.length
    dropped += sent.published.servers.length - servers.length
    published = { tools, servers }
  }

  return {
    naming: { prefix: sent.naming.prefix, separator: sent.naming.separator },
    declared,
    published,
    dropped,
  }
}

function usableName(name: string): boolean {
  return name.trim() !== '' && name.length <= MAX_TOOL_NAME
}

/**
 * Built from z.looseObject like the served schema (looseShape in agent-mcp-server.ts), so
 * `required` matches what the model is given. Empty when the schema cannot be converted.
 */
export function parametersOf(shape: ZodRawShape): ToolParameter[] {
  let document: unknown
  try {
    document = z.toJSONSchema(z.looseObject(shape))
  } catch {
    return []
  }
  if (!isPlainRecord(document)) return []
  const properties = document['properties']
  if (!isPlainRecord(properties)) return []
  const required = new Set(
    Array.isArray(document['required'])
      ? document['required'].filter((one): one is string => typeof one === 'string')
      : [],
  )
  return Object.entries(properties).map(([name, schema]) => ({
    name,
    type: typeWordOf(schema),
    required: required.has(name),
    ...(isPlainRecord(schema) && typeof schema['description'] === 'string'
      ? { description: schema['description'] }
      : {}),
  }))
}

/** What the app declared to an agent, as both adapters publish it; `null` when it declared none. */
export function declaredToolsetOf(toolset: AgentToolset | undefined): DeclaredToolset | null {
  return toolset === undefined
    ? null
    : {
        server: toolset.server,
        ...(toolset.instructions === undefined ? {} : { instructions: toolset.instructions }),
        tools: toolset.tools.map((one) => ({
          name: one.name,
          description: one.description,
          parameters: parametersOf(one.input),
        })),
      }
}

function typeWordOf(schema: unknown): string {
  if (!isPlainRecord(schema)) return 'unknown'
  // Read `enum` before `type`: Zod 4 emits an enum as {type:'string', enum:[...]}.
  const members = schema['enum']
  if (Array.isArray(members) && members.length > 0) {
    return members.map((one) => (typeof one === 'string' ? `'${one}'` : String(one))).join(' | ')
  }
  const type = schema['type']
  if (typeof type === 'string') return type
  if (Array.isArray(type)) {
    const words = type.filter((one): one is string => typeof one === 'string')
    if (words.length > 0) return words.join(' | ')
  }
  for (const key of ['anyOf', 'oneOf', 'allOf'] as const) {
    const arm = schema[key]
    if (!Array.isArray(arm)) continue
    const words = [...new Set(arm.map(typeWordOf))].filter((word) => word !== 'unknown')
    if (words.length > 0) return words.join(' | ')
  }
  return 'unknown'
}
