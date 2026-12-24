import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { AgentToolset } from '../agent-tools'
import { listEveryTool } from '../external-mcp'
import { withDeadline } from '../internal/bounded'
import { declaredToolsetOf } from '../tool-inventory'

/** The part of a context OpenCode keeps free; past the rest it condenses the conversation. */
const RESERVED_PERCENT = 15

/**
 * OpenCode's own reserve is 16,000 tokens in a small context, which with BroCrew's part leaves the
 * conversation nothing, so it condensed at every message and answered old ones.
 */
export const COMPACTION = { buffer: `${String(RESERVED_PERCENT)}%` } as const

/** The least a conversation has to have, in tokens: below it a condensed one loses its thread. */
const LEAST_ROOM = 7_000

/** What small models make of BroCrew's instructions and tools. */
const CHARS_PER_TOKEN = 3.6

/** OpenCode's own tools and instructions, in tokens. */
const OPENCODES_PART = 6_500

export const TOOLS_WITHIN_MS = 5_000

/** How OpenCode reaches an MCP server. */
export interface McpServerAt {
  readonly url: string
  readonly headers?: Record<string, string>
}

/** How long the tools of a server are as text; one that doesn't say in time counts for nothing. */
async function lengthOfTools(server: McpServerAt, signal?: AbortSignal): Promise<number> {
  const client = new Client({ name: 'brocrew', version: '1' })
  const list = async () => {
    const requestInit = { headers: server.headers ?? {} }
    const transport = new StreamableHTTPClientTransport(new URL(server.url), { requestInit })
    await client.connect(transport, { signal })
    return listEveryTool(client, { signal })
  }
  try {
    // The client's own signal leaves out a step of connecting; closing it below ends them all.
    const tools = await withDeadline(list(), TOOLS_WITHIN_MS, server.url)
    return JSON.stringify(
      tools.map(({ name, description, inputSchema }) => [name, description, inputSchema]),
    ).length
  } catch {
    return 0
  } finally {
    await client.close().catch(() => undefined)
  }
}

/** About how many tokens every request carries before anything a person says. */
export async function sentWithEveryRequest(
  { systemHint, agentTools }: { systemHint?: string; agentTools?: AgentToolset },
  others: readonly McpServerAt[],
  signal?: AbortSignal,
): Promise<number> {
  const tools = agentTools ? JSON.stringify(declaredToolsetOf(agentTools)) : ''
  const more = await Promise.all(others.map((server) => lengthOfTools(server, signal)))
  const length = more.reduce((sum, one) => sum + one, (systemHint?.length ?? 0) + tools.length)
  return Math.round(length / CHARS_PER_TOKEN) + OPENCODES_PART
}

/** The context a conversation needs beside what is sent with every request. */
export const contextFor = (sent: number): number =>
  Math.ceil((sent + LEAST_ROOM) / (1 - RESERVED_PERCENT / 100))
