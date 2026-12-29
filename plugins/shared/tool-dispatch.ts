import { CALL_RECEIPT_CAPABILITY, withCallReceipt, type CallReceipts } from './call-receipts.js'
import { currentRequestSignal } from './request-signal.js'
export class PublicToolError extends Error {}
/**
 * A tool's own list of the arguments that name files it takes. BroCrew reads it from the tool list
 * to copy such a file over for an agent on another machine; no other reader.
 */
export const FILE_FIELDS_META = 'brocrewFileFields'
/**
 * What a call of the tool does, in plain words that complete "BroBot wants to". BroCrew reads it from
 * the tool list for the question it asks a person; without it, the question names the tool.
 */
export const WANTS_TO_META = 'brocrewWantsTo'
/** What a tool's place in the list says to BroCrew alone, beside its name and arguments. */
export const notesForTheApp = (wantsTo: string | undefined, files?: readonly string[]) => ({
  _meta: {
    ...(wantsTo === undefined ? {} : { [WANTS_TO_META]: wantsTo }),
    ...(files?.length ? { [FILE_FIELDS_META]: [...files] } : {}),
  },
})
export interface ToolDefinition {
  name: string
  description: string
  _meta?: Record<string, unknown>
  inputSchema: {
    type: 'object'
    properties: Record<string, unknown>
    required?: string[]
    additionalProperties?: boolean
  }
}
export async function dispatchTool<T extends { definition: { name: string } }, R>(
  tools: readonly T[],
  name: string,
  args: unknown,
  execute: (tool: T, args: Record<string, unknown>) => R | Promise<R>,
) {
  const tool = tools.find((t) => t.definition.name === name)
  if (!tool) return { content: [{ type: 'text', text: `Unknown tool: ${name}` }] }
  try {
    return await execute(tool, (args as Record<string, unknown>) ?? {})
  } catch (err: unknown) {
    return {
      content: [
        { type: 'text', text: `Error: ${err instanceof Error ? err.message : String(err)}` },
      ],
      ...(err instanceof PublicToolError ? {} : { isError: true }),
    }
  }
}
type CallParams = Parameters<typeof withCallReceipt>[1]
/**
 * One MCP session's tools: the list, and each call cancellable by its caller, its connection or a
 * receipt. The plugin registers these with its own SDK and runs the call in `call`.
 */
export function toolServerCore<P extends CallParams, X extends { signal: AbortSignal }, R>(
  tools: readonly { definition: ToolDefinition }[],
  receipts: CallReceipts | undefined,
  call: (params: P, signal: AbortSignal, extra: X) => Promise<R>,
) {
  return {
    capabilities: {
      tools: {},
      ...(receipts && { experimental: { [CALL_RECEIPT_CAPABILITY]: {} } }),
    },
    listTools: async () => ({ tools: tools.map((t) => t.definition) }),
    async callTool({ params }: { params: P }, extra: X) {
      const gone = currentRequestSignal()
      const signal = gone ? AbortSignal.any([extra.signal, gone]) : extra.signal
      return withCallReceipt(receipts, params, signal, (own) => call(params, own, extra))
    },
  }
}
