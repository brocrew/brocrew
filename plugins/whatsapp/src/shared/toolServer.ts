import {
  conversationContext,
  type ConversationContext,
} from '../../../shared/conversation-messages.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { dispatchTool, type ToolDefinition } from '../../../shared/tool-dispatch.js'
import { currentRequestSignal } from '../../../shared/request-signal.js'
import {
  withCallReceipt,
  CALL_RECEIPT_CAPABILITY,
  type CallReceipts,
} from '../../../shared/call-receipts.js'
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
export function createToolServer(options: ToolServerOptions): Server {
  const { name, version, tools } = options
  const server = new Server(
    { name, version },
    {
      capabilities: {
        tools: {},
        ...(options.receipts ? { experimental: { [CALL_RECEIPT_CAPABILITY]: {} } } : {}),
      },
    },
  )
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => t.definition),
  }))
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const { name: toolName, arguments: args } = request.params
    const disconnected = currentRequestSignal()
    const signal = disconnected ? AbortSignal.any([extra.signal, disconnected]) : extra.signal
    return withCallReceipt(options.receipts, request.params, signal, async (signal) => {
      return await dispatchTool(tools, toolName, args, (tool, parsed) =>
        tool.execute(parsed, signal, conversationContext(request.params._meta)),
      )
    })
  })
  return server
}
