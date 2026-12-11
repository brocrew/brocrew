import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { withCallReceipt, CALL_RECEIPT_CAPABILITY } from '../../shared/call-receipts.js'
import type { CallReceipts } from '../../shared/call-receipts.js'
import { currentRequestSignal } from '../../shared/request-signal.js'
import { dispatchTool } from '../../shared/tool-dispatch.js'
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
  const server = new Server(
    { name, version },
    { capabilities: { tools: {}, experimental: { [CALL_RECEIPT_CAPABILITY]: {} } } },
  )
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => t.definition),
  }))
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const gone = currentRequestSignal()
    const signal = gone ? AbortSignal.any([extra.signal, gone]) : extra.signal
    return withCallReceipt(receipts, request.params, signal, (own) =>
      dispatchTool(tools, request.params.name, request.params.arguments, (tool, args) =>
        tool.execute(args, own),
      ),
    )
  })
  return server
}
