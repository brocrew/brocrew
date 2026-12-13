import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'

/** A real local MCP server on its own kernel-assigned `127.0.0.1` port, in this process. */
export interface LocalServer {
  readonly url: string
  /** The `Authorization` header of each request it was sent, in order. */
  readonly authorizations: readonly (string | undefined)[]
  close(): Promise<void>
}

/**
 * ⚠️ **A fresh server and transport PER REQUEST, which is the reference implementation's own
 * stateless shape.** ⛔ One long-lived stateless transport rejects the `initialized` notification
 * that follows `initialize` — measured, not guessed: the client's `connect()` threw
 * *"Error POSTing to endpoint"* against a shared instance and succeeds against this one.
 *
 * Given a `bearer`, it answers only requests that carry it, as a plugin's route does. Given
 * `before`, each tool call waits for it, as a tool that takes its time does.
 */
export async function startLocalMcpServer(
  tools: readonly string[],
  bearer?: string,
  before?: () => Promise<void>,
  answer = 'never called',
): Promise<LocalServer> {
  const authorizations: (string | undefined)[] = []
  const build = async (): Promise<StreamableHTTPServerTransport> => {
    const mcp = new McpServer({ name: 'fixture', version: '1' })
    for (const name of tools) {
      mcp.registerTool(name, { description: `the fixture's ${name}` }, async () => {
        await before?.()
        return { content: [{ type: 'text' as const, text: answer }] }
      })
    }
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
    await mcp.connect(transport)
    return transport
  }
  const http: Server = createServer((req, res) => {
    authorizations.push(req.headers.authorization)
    if (bearer !== undefined && req.headers.authorization !== `Bearer ${bearer}`) {
      res.writeHead(401).end()
      return
    }
    void (async (): Promise<void> => {
      const transport = await build()
      res.on('close', () => void transport.close())
      await transport.handleRequest(req, res)
    })()
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  const port = (http.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${String(port)}/mcp`,
    authorizations,
    close: async () => {
      await new Promise<void>((resolve) => http.close(() => resolve()))
    },
  }
}
