import type { ToolNaming } from '@brobot2/shared/tool-naming'

/** The adapter writes MCP tools in the same form as the other providers' names. */
export const OPENCODE_TOOL_NAMING: ToolNaming = { prefix: 'mcp__', separator: '__' }

/** OpenCode names an MCP tool `server_tool`, writing `_` for other characters in either name. */
export const opencodeName = (name: string): string => name.replace(/[^a-zA-Z0-9_-]/g, '_')

/** The name OpenCode declares a server's tool under. */
export const opencodeToolName = (server: string, tool: string): string =>
  `${opencodeName(server)}_${opencodeName(tool)}`

/** The declared server and the tool an OpenCode tool name stands for, if it is one of theirs. */
export function mcpToolOf(
  servers: readonly string[],
  name: string,
): { server: string; tool: string } | undefined {
  const server = servers.find((one) => name.startsWith(`${opencodeName(one)}_`))
  return server === undefined ? undefined : { server, tool: name.slice(server.length + 1) }
}
