import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  type ServerCapabilities,
} from '@modelcontextprotocol/sdk/types.js'
import {
  dispatchTool,
  PublicToolError,
  type ToolDefinition,
} from '../../../shared/tool-dispatch.js'
import { currentRequestSignal } from '../../../shared/request-signal.js'
import type { CallTrace } from '../callJournal.js'
import {
  withCallReceipt,
  CALL_RECEIPT_CAPABILITY,
  type CallReceipts,
} from '../../../shared/call-receipts.js'
export { PublicToolError } from '../../../shared/tool-dispatch.js'
export type { ToolDefinition } from '../../../shared/tool-dispatch.js'
export type ToolActivity =
  | 'browser-ready'
  | 'page-ready'
  | 'page-response'
  | 'page-loaded'
  | 'screenshot-captured'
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
export interface StaticResource {
  uri: string
  name: string
  description?: string
  mimeType?: string
  read(): string
}
export interface ToolServerOptions {
  name: string
  version: string
  tools: ToolHandler[]
  receipts?: CallReceipts
  resources?: StaticResource[]
  context?: Record<string, unknown>
  customize?: (server: Server) => void
  observe?: (tool: string, args: unknown, signal: AbortSignal, appCall?: string) => CallObserver
}
export function createToolServer(options: ToolServerOptions): Server {
  const { name, version, tools, resources = [], context = {} } = options
  const capabilities: ServerCapabilities = { tools: {} }
  if (options.receipts) capabilities.experimental = { [CALL_RECEIPT_CAPABILITY]: {} }
  if (resources.length > 0) {
    capabilities.resources = {}
  }
  const server = new Server({ name, version }, { capabilities })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => t.definition),
  }))
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const { name: toolName, arguments: args } = request.params
    const disconnected = currentRequestSignal()
    const signal = disconnected ? AbortSignal.any([extra.signal, disconnected]) : extra.signal
    return withCallReceipt(options.receipts, request.params, signal, async (callSignal) => {
      let active = true
      let progress = 0
      const appCall = request.params._meta?.['brocrew/call']
      const trace = options.observe?.(
        tools.some((t) => t.definition.name === toolName) ? toolName : 'unknown-tool',
        args,
        callSignal,
        typeof appCall === 'string' && /^[\w-]{1,64}$/.test(appCall) ? appCall : undefined,
      )
      let thrown: unknown
      const result = await dispatchTool(tools, toolName, args, async (tool, parsed) => {
        try {
          return await tool.execute(parsed, {
            ...context,
            signal: callSignal,
            trace,
            activity(stage) {
              trace?.stage(stage)
              const progressToken = request.params._meta?.progressToken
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
    })
  })
  if (resources.length > 0) {
    server.setRequestHandler(ListResourcesRequestSchema, async () => ({
      resources: resources.map((r) => ({
        uri: r.uri,
        name: r.name,
        description: r.description,
        mimeType: r.mimeType ?? 'text/markdown',
      })),
    }))
    server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
      const { uri } = request.params
      const resource = resources.find((r) => r.uri === uri)
      if (!resource) throw new Error(`Unknown resource: ${uri}`)
      return {
        contents: [
          {
            uri: resource.uri,
            mimeType: resource.mimeType ?? 'text/markdown',
            text: resource.read(),
          },
        ],
      }
    })
  }
  if (options.customize) {
    options.customize(server)
  }
  return server
}
