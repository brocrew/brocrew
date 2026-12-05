import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { createServer, type ServerResponse } from 'node:http'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createAgentMcpServer, type AgentMcpDispatch } from '../agent-mcp-server'
import type { AgentToolset } from '../agent-tools'
import { readString } from '../wire-values'

export interface AgentMcpLaunch {
  readonly name: string
  readonly url: string
}

interface ListReceipt {
  outcome: 'pending' | 'finished' | 'closed'
  arrivedMs: number
  decodedMs: number
  replyMs?: number
  rpcError?: true
  finishedMs?: number
  closedMs?: number
  status?: number
}

interface Discovery {
  initializedAt: number
  pendingPosts: number
  closedPosts: number
  list?: ListReceipt
}

function discoveryMs(discovery: Discovery, at = performance.now()): number {
  return Math.round(at - discovery.initializedAt)
}

// One child owns the endpoint and the tool closures, just as one Claude query owns its SDK server.
export async function openAgentMcpHttp(toolset: AgentToolset, dispatch: AgentMcpDispatch) {
  const clients = new Set<ReturnType<typeof createAgentMcpServer>['instance']>()
  const sessions = new Map<
    string,
    { transport: StreamableHTTPServerTransport; discovery: Discovery }
  >()
  const post = new AsyncLocalStorage<{ arrivedAt: number; response: ServerResponse }>()
  // Codex can delete the session before publishing its startup failure.
  let latestDiscovery: Discovery | undefined
  let closed = false
  const http = createServer((request, response) => {
    const arrivedAt = performance.now()
    void (async () => {
      if (closed || request.url !== '/mcp') {
        response.writeHead(404).end()
        return
      }
      const sessionId = request.headers['mcp-session-id']
      const session = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined
      let transport = session?.transport
      let parsed: unknown
      if (transport === undefined) {
        if (sessionId !== undefined || request.method !== 'POST') {
          response.writeHead(404).end()
          return
        }
        const chunks: Buffer[] = []
        for await (const chunk of request) chunks.push(Buffer.from(chunk))
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        } catch {
          response.writeHead(400).end()
          return
        }
        if (closed) {
          response.end()
          return
        }
        const sdk = createAgentMcpServer(toolset, dispatch).instance
        clients.add(sdk)
        const discovery: Discovery = { initializedAt: 0, pendingPosts: 0, closedPosts: 0 }
        const connected = new StreamableHTTPServerTransport({
          sessionIdGenerator: randomUUID,
          enableJsonResponse: true,
          onsessioninitialized: (id) => {
            discovery.initializedAt = performance.now()
            latestDiscovery = discovery
            sessions.set(id, { transport: connected, discovery })
          },
        })
        try {
          await sdk.connect(connected)
        } catch (error) {
          clients.delete(sdk)
          await sdk.close()
          throw error
        }
        observeFirstList(connected, discovery, post)
        const previous = connected.onclose
        connected.onclose = () => {
          previous?.()
          clients.delete(sdk)
          if (connected.sessionId !== undefined) sessions.delete(connected.sessionId)
        }
        response.once('close', () => {
          if (connected.sessionId === undefined) void sdk.close()
        })
        transport = connected
      }
      if (
        session === undefined ||
        request.method !== 'POST' ||
        session.discovery.list !== undefined
      ) {
        await transport.handleRequest(request, response, parsed)
        return
      }
      const { discovery } = session
      discovery.pendingPosts += 1
      response.once('close', () => {
        if (!response.writableFinished && discovery.list === undefined) discovery.closedPosts += 1
      })
      try {
        await post.run({ arrivedAt, response }, () =>
          session.transport.handleRequest(request, response),
        )
      } finally {
        discovery.pendingPosts -= 1
      }
    })().catch(() => {
      if (!response.headersSent) response.writeHead(500)
      response.end()
    })
  })
  const close = async () => {
    if (closed) return
    closed = true
    await Promise.allSettled([...clients].map((sdk) => sdk.close()))
    clients.clear()
    sessions.clear()
    http.closeAllConnections()
    await new Promise<void>((resolve) => http.close(() => resolve()))
  }
  http.on('error', () => {
    void close()
  })
  try {
    await new Promise<void>((resolve, reject) => {
      http.once('error', reject)
      http.listen(0, '127.0.0.1', () => {
        http.off('error', reject)
        resolve()
      })
    })
    const at = http.address()
    if (at === null || typeof at === 'string') throw new Error('No loopback MCP address')
    const launch: AgentMcpLaunch = {
      name: toolset.server,
      url: `http://127.0.0.1:${at.port}/mcp`,
    }
    return {
      launch,
      close,
      noteStartup(params: unknown) {
        if (
          readString(params, 'name') !== toolset.server ||
          readString(params, 'status') !== 'failed' ||
          !readString(params, 'error').includes('timed out awaiting tools/list')
        )
          return
        const discovery = latestDiscovery
        const pending = discovery?.pendingPosts ?? 0
        const closedPosts = discovery?.closedPosts ?? 0
        const withoutList =
          pending > 0 || closedPosts > 0
            ? { outcome: 'undecoded', pending, closedPosts }
            : { outcome: 'unseen' }
        console.warn('[codex-mcp] core tools/list timeout', {
          ...(discovery?.list ?? withoutList),
          ...(discovery === undefined ? {} : { reportedMs: discoveryMs(discovery) }),
        })
      },
    }
  } catch (error) {
    await close()
    throw error
  }
}

function observeFirstList(
  transport: StreamableHTTPServerTransport,
  discovery: Discovery,
  post: AsyncLocalStorage<{ arrivedAt: number; response: ServerResponse }>,
) {
  let listId: string | number | undefined
  const forward = transport.onmessage
  transport.onmessage = (message, extra) => {
    if (
      discovery.list === undefined &&
      'method' in message &&
      message.method === 'tools/list' &&
      'id' in message
    ) {
      const request = post.getStore()
      if (request !== undefined) {
        listId = message.id
        const receipt: ListReceipt = {
          outcome: 'pending',
          arrivedMs: discoveryMs(discovery, request.arrivedAt),
          decodedMs: discoveryMs(discovery),
        }
        discovery.list = receipt
        const { response } = request
        response.once('finish', () => {
          if (receipt.outcome !== 'pending') return
          receipt.outcome = 'finished'
          receipt.finishedMs = discoveryMs(discovery)
          receipt.status = response.statusCode
        })
        response.once('close', () => {
          if (receipt.outcome !== 'pending') return
          receipt.outcome = 'closed'
          receipt.closedMs = discoveryMs(discovery)
        })
      }
    }
    forward?.(message, extra)
  }
  const send = transport.send.bind(transport)
  transport.send = (message, options) => {
    const receipt = discovery.list
    if (
      receipt !== undefined &&
      ('result' in message || 'error' in message) &&
      message.id === listId
    ) {
      receipt.replyMs = discoveryMs(discovery)
      if ('error' in message) receipt.rpcError = true
      listId = undefined
    }
    return send(message, options)
  }
}
