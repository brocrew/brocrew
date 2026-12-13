import { managedPluginHttpServers, type ManagedPluginMcpServer } from '../managed-plugin-mcp'
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk'
import { openAgentMcpHttp, type AgentMcpLaunch } from '../agent-mcp-http'
import type { AgentToolset } from '../agent-tools'

/**
 * How Claude reads a whole-number setting such as `MCP_TOOL_TIMEOUT` (CLI 2.1.322): an exponent
 * form that is a whole number, a number grouped in thousands, or else what parseInt reads; below 1
 * or not a number, it is not set.
 */
function claudeWholeNumber(raw: string): number | undefined {
  const text = raw.trim()
  let read: number
  if (text.length <= 32 && /^[+-]?(\d+(\.\d*)?|\.\d+)[eE][+-]?\d+$/.test(text)) {
    read = Number.isInteger(Number(text)) ? Number(text) : Number.NaN
  } else if (text.length <= 32 && /^[+-]?\d{1,3}([_,\u00A0\u202F ])\d{3}(?:\1\d{3})*$/.test(text)) {
    read = Number.parseInt(text.replace(/[_,\u00A0\u202F ]/g, ''), 10)
  } else {
    read = Number.parseInt(text, 10)
  }
  return Number.isFinite(read) && read >= 1 ? read : undefined
}

/**
 * Claude's limit on one call to BroCrew's tools, as its in-process server had it: an inherited
 * `MCP_TOOL_TIMEOUT` as Claude reads it (at least a second), else Claude's own default. Named on
 * BroCrew's address because, unnamed, Claude would also give an http server a 5-minute idle limit
 * and a 60-second limit per request that the in-process server never had.
 */
export function claudeToolCallLimitMs(env: NodeJS.ProcessEnv = process.env): number {
  const inherited = env['MCP_TOOL_TIMEOUT']
  const read = inherited === undefined ? undefined : claudeWholeNumber(inherited)
  return read === undefined ? 100_000_000 : Math.max(read, 1000)
}

/**
 * Only the app-known servers for this launch reach the child:
 *
 * > `strictMcpConfig` remains true. It does not mean *"no MCP"*; it means this child may load MCP
 * > only from the app-known `Options.mcpServers` assembled for this launch: BroBot's per-session
 * > tool server and globally registered external servers granted to this identity. Project
 * > `.mcp.json`, user settings, plugins and on-disk agent/frontmatter MCP remain excluded. The
 * > model-list probe receives neither set because it starts no turn, but retains the pin.
 */
export function claudeMcpServersFor(
  tools: AgentMcpLaunch | undefined,
  external: readonly { readonly name: string; readonly url: string; readonly via?: string }[] = [],
  managed: readonly ManagedPluginMcpServer[] = [],
): Record<string, McpServerConfig> | undefined {
  // An empty toolset gets no address of its own: one advertising nothing would still show in the
  // child's tool inventory.
  const ownServer = tools === undefined ? null : tools.name
  const pluginServers = managedPluginHttpServers(managed)
  if (ownServer === null && external.length === 0 && managed.length === 0) return undefined
  const servers: Record<string, McpServerConfig> = {}
  // A name clash throws rather than letting one entry replace another.
  const taken = new Set<string>(ownServer === null ? [] : [ownServer])
  for (const one of external) {
    if (taken.has(one.name)) {
      throw new Error(
        `external MCP server "${one.name}" collides with a server this launch already has; ` +
          `refusing to build a child whose tools could come from either`,
      )
    }
    taken.add(one.name)
  }
  // Each entry says how long a call may take, as the entry for BroCrew's own tools does: left
  // unsaid, the program cuts a call to an http server after 60 seconds.
  const timeout = claudeToolCallLimitMs()
  for (const one of external) {
    servers[one.name] = { type: 'http', url: one.via ?? one.url, timeout }
  }
  for (const [name, config] of Object.entries(pluginServers)) {
    if ([...taken].some((existing) => existing.toLowerCase() === name.toLowerCase()))
      throw new Error('Plugin unavailable. Try again.')
    servers[name] = { ...config, timeout }
  }
  if (ownServer === null) return servers
  return { ...servers, [ownServer]: { type: 'http', url: tools!.url, timeout } }
}

/** BroCrew's tools for one Claude launch, at a local address as Codex takes them; none for an empty set. */
export async function openClaudeAgentTools(toolset: AgentToolset | undefined) {
  if (toolset === undefined || toolset.tools.length === 0) return undefined
  if (toolset.atHost !== undefined)
    return { launch: { name: toolset.server, url: await toolset.atHost() }, close: async () => {} }
  return openAgentMcpHttp(toolset, (one, args) => one.call(args))
}
