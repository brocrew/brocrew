import {
  conversationContext,
  type ConversationContext,
} from '../../../shared/conversation-messages.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { dispatchTool, toolServerCore, type ToolDefinition } from '../../../shared/tool-dispatch.js'
import type { CallReceipts } from '../../../shared/call-receipts.js'
export { PublicToolError } from '../../../shared/tool-dispatch.js'
export type ToolResult = {
  isError?: boolean
  content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>
}
export interface ToolHandler {
  definition: ToolDefinition
  execute(
    args: Record<string, unknown>,
    signal: AbortSignal,
    caller?: ConversationContext,
  ): ToolResult | Promise<ToolResult>
}
export interface ToolServerOptions {
  name: string
  version: string
  tools: ToolHandler[]
  receipts?: CallReceipts
}
export function createToolServer({ name, version, tools, receipts }: ToolServerOptions): Server {
  const core = toolServerCore(tools, receipts, (params, signal) =>
    dispatchTool(tools, params.name, params.arguments, (tool, args) =>
      tool.execute(args, signal, conversationContext(params._meta)),
    ),
  )
  const server = new Server({ name, version }, { capabilities: core.capabilities })
  server.setRequestHandler(ListToolsRequestSchema, core.listTools)
  server.setRequestHandler(CallToolRequestSchema, core.callTool)
  return server
}
