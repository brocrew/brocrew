import { managedPluginHttpServers, type ManagedPluginMcpServer } from '../managed-plugin-mcp'
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk'
import { createAgentMcpServer } from '../agent-mcp-server'
import type { AgentToolset } from '../agent-tools'

/**
 * Only the app-known servers for this launch reach the child:
 *
 * > `strictMcpConfig` remains true. It does not mean *"no MCP"*; it means this child may load MCP
 * > only from the app-known `Options.mcpServers` assembled for this launch: BroBot's per-session
 * > in-process server and globally registered external servers granted to this identity. Project
 * > `.mcp.json`, user settings, plugins and on-disk agent/frontmatter MCP remain excluded. The
 * > model-list probe receives neither set because it starts no turn, but retains the pin.
 */
export function claudeMcpServersFor(
  toolset: AgentToolset | undefined,
  external: readonly { readonly name: string; readonly url: string }[] = [],
  managed: readonly ManagedPluginMcpServer[] = [],
): Record<string, McpServerConfig> | undefined {
  // An empty toolset gets no server of its own: one advertising nothing would still show in the
  // child's tool inventory.
  const ownServer = toolset === undefined || toolset.tools.length === 0 ? null : toolset.server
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
  for (const one of external) {
    servers[one.name] = { type: 'http', url: one.url }
  }
  for (const [name, config] of Object.entries(pluginServers)) {
    if ([...taken].some((existing) => existing.toLowerCase() === name.toLowerCase()))
      throw new Error('Plugin unavailable. Try again.')
    servers[name] = config
  }
  if (ownServer === null) return servers
  return {
    ...servers,
    [ownServer]: createAgentMcpServer(toolset!),
  }
}
