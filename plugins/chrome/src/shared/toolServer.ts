import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolRequest,
  type ServerNotification,
  type ServerRequest,
} from '@modelcontextprotocol/sdk/types.js'
import {
  dispatchTool,
  PublicToolError,
  toolServerCore,
  type ToolDefinition,
} from '../../../shared/tool-dispatch.js'
import type { CallTrace } from '../callJournal.js'
import type { CallReceipts } from '../../../shared/call-receipts.js'
export { PublicToolError } from '../../../shared/tool-dispatch.js'
export type ToolActivity =
  | 'browser-ready'
  | 'page-ready'
  | 'page-response'
  | 'page-loaded'
  | 'screenshot-captured'
  | 'waiting-for-site'
  | 'download-received'
  | 'download-saved'
interface ToolContext extends Record<string, unknown> {
  signal?: AbortSignal
  activity?: (stage: ToolActivity) => void
  trace?: CallTrace
}
/** Follows one call; `end` gets the error text the caller saw, if any. */
interface CallObserver extends CallTrace {
  stage(stage: string): void
  end(outcome: { error?: string; isError?: boolean }): void
}
export type ToolResult = {
  content: Array<{
    type: string
    text: string
  }>
}
export interface ToolHandler {
  definition: ToolDefinition
  execute(args: Record<string, unknown>, context: ToolContext): ToolResult | Promise<ToolResult>
}
export interface ToolServerOptions {
  name: string
  version: string
  tools: ToolHandler[]
  receipts?: CallReceipts
  observe?: (tool: string, args: unknown, signal: AbortSignal, appCall?: string) => CallObserver
}
export function createToolServer({ name, version, tools, receipts, observe }: ToolServerOptions) {
  const core = toolServerCore(
    tools,
    receipts,
    async (
      params: CallToolRequest['params'],
      callSignal,
      extra: RequestHandlerExtra<ServerRequest, ServerNotification>,
    ) => {
      const { name: toolName, arguments: args } = params
      let active = true
      let progress = 0
      const appCall = params._meta?.['brocrew/call']
      const trace = observe?.(
        tools.some((t) => t.definition.name === toolName) ? toolName : 'unknown-tool',
        args,
        callSignal,
        typeof appCall === 'string' && /^[\w-]{1,64}$/.test(appCall) ? appCall : undefined,
      )
      let thrown: unknown
      const result = await dispatchTool(tools, toolName, args, async (tool, parsed) => {
        try {
          return await tool.execute(parsed, {
            signal: callSignal,
            trace,
            activity(stage) {
              trace?.stage(stage)
              const progressToken = params._meta?.progressToken
              if (active && !callSignal.aborted && progressToken !== undefined)
                void extra
                  .sendNotification({
                    method: 'notifications/progress',
                    params: { progressToken, progress: ++progress, message: stage },
                  })
                  .catch(() => undefined)
            },
          })
        } catch (error) {
          thrown = error ?? 'unknown'
          throw error
        } finally {
          active = false
        }
      })
      trace?.end(
        thrown === undefined
          ? {}
          : {
              error: thrown instanceof Error ? thrown.message : String(thrown),
              isError: !(thrown instanceof PublicToolError),
            },
      )
      return result
    },
  )
  const server = new Server({ name, version }, { capabilities: core.capabilities })
  server.setRequestHandler(ListToolsRequestSchema, core.listTools)
  server.setRequestHandler(CallToolRequestSchema, core.callTool)
  return server
}
