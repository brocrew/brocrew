import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { CallReceipts } from '../../shared/call-receipts.js'
import { dispatchTool, toolServerCore } from '../../shared/tool-dispatch.js'
import type { ToolDefinition } from '../../shared/tool-dispatch.js'

export type ToolResult = { isError?: boolean; content: Array<{ type: 'text'; text: string }> }
export interface ToolHandler {
  definition: ToolDefinition
  execute(args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult>
}

/** One MCP session's server: the tools, each call cancellable by its caller or the connection. */
export function createToolServer(
  name: string,
  version: string,
  tools: ToolHandler[],
  receipts: CallReceipts,
): Server {
  const core = toolServerCore(tools, receipts, (params, signal) =>
    dispatchTool(tools, params.name, params.arguments, (tool, args) => tool.execute(args, signal)),
  )
  const server = new Server({ name, version }, { capabilities: core.capabilities })
  server.setRequestHandler(ListToolsRequestSchema, core.listTools)
  server.setRequestHandler(CallToolRequestSchema, core.callTool)
  return server
}
