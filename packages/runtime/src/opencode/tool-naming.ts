import type { ToolNaming } from '@brobot2/shared/tool-naming'

/** The adapter writes MCP tools in the same form as the other providers' names. */
export const OPENCODE_TOOL_NAMING: ToolNaming = { prefix: 'mcp__', separator: '__' }
