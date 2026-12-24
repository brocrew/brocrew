import { Agent, createServer, request, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { PassThrough } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { offerForwarding, toolProxy } from '../src/remote/forward'

/**
 * A tool call goes over two kept connections: the provider's to its host, and the app's to the
 * tool's own server. A call sent just as its connection is closed at the other end is lost, so
 * whoever sends the calls leaves a quiet connection before whoever takes them closes it.
 */

/** How long Codex keeps a quiet connection. */
const CODEX_KEEPS_SECONDS = 90

const ends: (() => unknown)[] = []
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end()
})

/**
 * A tool's server that keeps a quiet connection for so long. It announces that, unless it answers
 * with an event stream as MCP servers do: those set the connection header themselves.
 */
async function aToolServer(keepsMs: number, announces = true) {
  const connections: { readonly socket: Socket; leftBy?: 'the app' | 'the server' }[] = []
  const server = createServer({ keepAliveTimeout: keepsMs }, (incoming, reply) => {
    if (!announces)
      reply.writeHead(200, { 'content-type': 'text/event-stream', connection: 'keep-alive' })
    incoming.resume().on('end', () => reply.end('answered'))
  })
  server.on('connection', (socket) => {
    const connection: (typeof connections)[number] = { socket }
    connections.push(connection)
    socket.on('end', () => (connection.leftBy ??= 'the app'))
    socket.on('close', () => (connection.leftBy ??= 'the server'))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  ends.push(() => {
    server.closeAllConnections()
    return new Promise((resolve) => server.close(resolve))
  })
  return {
    connections,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
  }
}

/** A conversation whose provider reaches the server through its host and the app. */
async function throughBothEnds(url: string) {
  const [toHost, toApp] = [new PassThrough(), new PassThrough()]
  const app = new RemoteLink(toApp, toHost)
  const host = new RemoteLink(toHost, toApp)
  const offered = offerForwarding(app, 'fictional', () => [{ name: 'tools', url }])
  const proxy = toolProxy()
  await proxy.ready()
  const address = proxy.serve('fictional', () => host)('tools')
  const provider = new Agent({ keepAlive: true })
  ends.push(() => {
    provider.destroy()
    proxy.forget('fictional')
    offered.dispose()
    app.close()
    host.close()
  })
  const call = () =>
    new Promise<{ body: string; headers: IncomingHttpHeaders }>((resolve, reject) => {
      request(address, { method: 'POST', agent: provider }, (incoming) => {
        let body = ''
        incoming.setEncoding('utf8')
        incoming.on('data', (piece: string) => (body += piece))
        incoming.on('end', () => resolve({ body, headers: incoming.headers }))
        incoming.on('error', reject)
      })
        .on('error', reject)
        .end('{}')
    })
  return { call, offered }
}

it("keeps a provider's quiet connection for longer than Codex does", async () => {
  const { url } = await aToolServer(5_000)
  const { call } = await throughBothEnds(url)
  const { body, headers } = await call()
  expect(body).toBe('answered')
  const kept = Number(/timeout=(\d+)/.exec(String(headers['keep-alive']))?.[1])
  expect(kept).toBeGreaterThan(CODEX_KEEPS_SECONDS)
})

it("leaves a tool server's quiet connection before that server closes it", async () => {
  const { url, connections } = await aToolServer(2_000)
  const { call } = await throughBothEnds(url)
  await call()
  await vi.waitFor(() => expect(connections[0]!.leftBy).toBeDefined(), { timeout: 5_000 })
  expect(connections[0]!.leftBy).toBe('the app')
  expect((await call()).body).toBe('answered')
  expect(connections).toHaveLength(2)
})

it('leaves in time when the server closes after five seconds without announcing it', async () => {
  const { url, connections } = await aToolServer(5_000, false)
  const { call } = await throughBothEnds(url)
  expect((await call()).body).toBe('answered')
  await vi.waitFor(() => expect(connections[0]!.leftBy).toBeDefined(), { timeout: 8_000 })
  expect(connections[0]!.leftBy).toBe('the app')
}, 10_000)

it('sends calls that follow each other over one connection, until the conversation ends', async () => {
  const { url, connections } = await aToolServer(60_000)
  const { call, offered } = await throughBothEnds(url)
  for (let sent = 0; sent < 3; sent++) await call()
  expect(connections).toHaveLength(1)
  expect(connections[0]!.leftBy).toBeUndefined()
  offered.dispose()
  await vi.waitFor(() => expect(connections[0]!.leftBy).toBe('the app'))
})
