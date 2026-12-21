import { expect, it } from 'vitest'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import { startMcpHttp } from '../../shared/mcp-http.js'
import { createToolServer } from '../src/shared/toolServer.js'
import {
  CallReceipts,
  CALL_RECEIPT_CAPABILITY,
  CALL_RECEIPT_META,
  CALL_RECEIPT_TOOL,
} from '../../shared/call-receipts.js'

const listen = (createServer: () => Server, port = 0) =>
  startMcpHttp({
    createApp: createMcpExpressApp,
    port,
    createTransport: (settings) => new StreamableHTTPServerTransport(settings),
    connect: (transport) => createServer().connect(transport),
    isInitializeRequest,
    ssePingIntervalMs: 0,
  })

function observeCall(events: string[], onAbort?: () => void) {
  return (tool: string, _args: unknown, signal: AbortSignal) => {
    events.push(`begin:${tool}`)
    if (onAbort)
      signal.addEventListener(
        'abort',
        () => {
          events.push('abort')
          onAbort()
        },
        { once: true },
      )
    return {
      id: 1,
      phase(phase: string) {
        events.push(`phase:${phase}`)
      },
      hold: () => () => undefined,
      holderOf: () => () => undefined,
      stage(stage: string) {
        events.push(`stage:${stage}`)
      },
      end() {
        events.push('end')
      },
    }
  }
}

it('cancels the active HTTP request when its MCP caller leaves', async () => {
  const entered = Promise.withResolvers<AbortSignal>(),
    cancelled = Promise.withResolvers<boolean>()
  const running = await listen(() =>
    createToolServer({
      name: 'test',
      version: '1',
      tools: [
        {
          definition: { name: 'hold', inputSchema: { type: 'object' } },
          async execute(_args, { signal }) {
            entered.resolve(signal!)
            await new Promise((resolve) =>
              signal!.addEventListener('abort', resolve, { once: true }),
            )
            cancelled.resolve(signal!.aborted)
            return { content: [] }
          },
        },
      ],
    }),
  )
  const url = new URL(
    `http://127.0.0.1:${(running.httpServer.address() as { port: number }).port}/mcp`,
  )
  const client = new Client({ name: 'caller', version: '1' })
  const transport = new StreamableHTTPClientTransport(url)
  try {
    await client.connect(transport)
    const controller = new AbortController()
    const pending = fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-session-id': transport.sessionId!,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 77,
        method: 'tools/call',
        params: { name: 'hold', arguments: {} },
      }),
      signal: controller.signal,
    }).then((response) => response.text())
    const rejected = expect(pending).rejects.toThrow()
    const signal = await entered.promise
    expect(signal.aborted).toBe(false)
    controller.abort()
    await rejected
    expect(await cancelled.promise).toBe(true)
  } finally {
    await client.close()
    await running.close()
  }
})

it('answers a private completion query only after a cancelled tool callback ends', async () => {
  const events: string[] = []
  const receipts = new CallReceipts()
  const cancel = receipts.cancel.bind(receipts)
  receipts.cancel = async (id, signal) => {
    const state = await cancel(id, signal)
    events.push('receipt')
    return state
  }
  const entered = Promise.withResolvers<void>()
  const ended = Promise.withResolvers<void>()
  const journalAborted = Promise.withResolvers<void>()
  const running = await listen(() =>
    createToolServer({
      name: 'test',
      version: '1',
      receipts,
      observe: observeCall(events, () => journalAborted.resolve()),
      tools: [
        {
          definition: { name: 'hold', inputSchema: { type: 'object' } },
          async execute(_args, { signal }) {
            entered.resolve()
            await new Promise<void>((resolve) =>
              signal!.addEventListener('abort', () => resolve(), { once: true }),
            )
            await ended.promise
            return { content: [] }
          },
        },
      ],
    }),
  )
  const url = new URL(
    `http://127.0.0.1:${(running.httpServer.address() as { port: number }).port}/mcp`,
  )
  const caller = new Client({ name: 'caller', version: '1' })
  const witness = new Client({ name: 'witness', version: '1' })
  const id = { slot: 0, generation: 1 }
  try {
    await caller.connect(new StreamableHTTPClientTransport(url))
    expect(caller.getServerCapabilities()?.experimental?.[CALL_RECEIPT_CAPABILITY]).toEqual({})
    await witness.connect(new StreamableHTTPClientTransport(url))
    const abort = new AbortController()
    const pending = caller.callTool(
      { name: 'hold', arguments: {}, _meta: { [CALL_RECEIPT_META]: id } },
      undefined,
      { signal: abort.signal },
    )
    void pending.catch(() => undefined)
    await entered.promise
    expect(events).toEqual(['begin:hold'])
    const receipt = witness.callTool({ name: CALL_RECEIPT_TOOL, arguments: { id } })
    await journalAborted.promise
    const early = await Promise.race([
      receipt.then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 50)),
    ])
    expect(early).toBe(false)
    expect(events).toEqual(['begin:hold', 'abort'])
    ended.resolve()
    expect((await receipt).content).toEqual([
      { type: 'text', text: JSON.stringify({ id, state: 'ended' }) },
    ])
    expect(events).toEqual(['begin:hold', 'abort', 'end', 'receipt'])
    await pending
  } finally {
    ended.resolve()
    await Promise.allSettled([caller.close(), witness.close()])
    await running.close()
  }
})

it('records a tool call while preserving its completion receipt', async () => {
  const receipts = new CallReceipts()
  const events: string[] = []
  const server = createToolServer({
    name: 'test',
    version: '1',
    receipts,
    observe: observeCall(events),
    tools: [
      {
        definition: { name: 'act', inputSchema: { type: 'object' } },
        execute(_args, { trace, activity }) {
          trace?.phase('action')
          activity?.('page-ready')
          return { content: [] }
        },
      },
    ],
  })
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js')
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const caller = new Client({ name: 'caller', version: '1' })
  await Promise.all([server.connect(serverTransport), caller.connect(clientTransport)])
  const id = { slot: 0, generation: 1 }
  try {
    await caller.callTool({ name: 'act', arguments: {}, _meta: { [CALL_RECEIPT_META]: id } })
    expect((await caller.callTool({ name: CALL_RECEIPT_TOOL, arguments: { id } })).content).toEqual(
      [{ type: 'text', text: JSON.stringify({ id, state: 'ended' }) }],
    )
    expect(events).toEqual(['begin:act', 'phase:action', 'stage:page-ready', 'end'])
  } finally {
    await caller.close()
    await server.close()
  }
})

it('remembers an early cancellation across a lost reply and slot reuse', async () => {
  const receipts = new CallReceipts()
  let effects = 0
  const server = createToolServer({
    name: 'test',
    version: '1',
    receipts,
    tools: [
      {
        definition: { name: 'act', inputSchema: { type: 'object' } },
        execute() {
          effects++
          return { content: [] }
        },
      },
    ],
  })
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js')
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const caller = new Client({ name: 'caller', version: '1' })
  await Promise.all([server.connect(serverTransport), caller.connect(clientTransport)])
  const first = { slot: 0, generation: 1 }
  const next = { slot: 0, generation: 2 }
  const cancel = (id: typeof first) =>
    caller.callTool({ name: CALL_RECEIPT_TOOL, arguments: { id } })
  const act = (id: typeof first) =>
    caller.callTool({ name: 'act', arguments: {}, _meta: { [CALL_RECEIPT_META]: id } })
  try {
    await cancel(first)
    expect((await cancel(first)).content).toEqual([
      { type: 'text', text: JSON.stringify({ id: first, state: 'never-started' }) },
    ])
    await act(first).catch(() => undefined)
    expect(effects).toBe(0)
    await act(next)
    await act(first).catch(() => undefined)
    await act(next).catch(() => undefined)
    expect(effects).toBe(1)
    expect((await cancel(next)).content).toEqual([
      { type: 'text', text: JSON.stringify({ id: next, state: 'ended' }) },
    ])
  } finally {
    await caller.close()
    await server.close()
  }
})

it('preserves the real bind error when the HTTP port is already occupied', async () => {
  const occupied = createServer()
  occupied.listen(0, '127.0.0.1')
  await once(occupied, 'listening')
  try {
    await expect(
      listen(
        () => new Server({ name: 'fictional-bind-error', version: '1' }),
        (occupied.address() as { port: number }).port,
      ),
    ).rejects.toMatchObject({ code: 'EADDRINUSE' })
  } finally {
    await new Promise<void>((resolve, reject) =>
      occupied.close((error) => (error ? reject(error) : resolve())),
    )
  }
})
