import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

/** Calls one tool at a launch's local tool address, as the provider child does, and returns its raw answer. */
export async function callAtAddress(
  url: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ content: unknown[]; _meta?: unknown }> {
  const client = new Client({ name: 'fictional-provider-child', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url)))
  try {
    return (await client.callTool({ name, arguments: args })) as {
      content: unknown[]
      _meta?: unknown
    }
  } finally {
    await client.close()
  }
}
