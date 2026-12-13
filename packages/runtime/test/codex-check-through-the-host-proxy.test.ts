import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { RemoteLink } from '@brobot2/shared/remote-link'
import type { RuntimeEvent } from '../src'
import type { AgentToolDefinition, AgentToolset } from '../src/agent-tools'
import { CodexRuntime } from '../src/codex'
import { CORE_TOOL_WAIT_SECONDS } from '../src/codex/core-tool-deadline'
import { createRemoteRuntime } from '../src/remote/runtime'
import { turnOperations } from '../src/remote/server'
import { checkAtTheHost } from '../src/remote/tools'
import { atOnce } from './fake-claude-query'
import { FakeRuntime } from './fake-runtime'
import { readinessHomes, Wire } from './fixtures/plugin-readiness'

/**
 * Codex reaches BroCrew's own tools at its host's proxy, as Claude does, on the app's machine and
 * on a server. The endpoint on the app's machine asks Codex's check, at its host, before it runs
 * a tool.
 */

const HOSTS = [
  ["on the app's machine", true],
  ['on a server', false],
] as const

const { home } = readinessHomes()
// The shared homes come with stopped clocks; these calls cross real sockets.
beforeEach(() => vi.useRealTimers())
const ends: (() => unknown)[] = []
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end()
  vi.restoreAllMocks()
})

const ACT = 'message_act_12345678-1234-4123-8123-123456789abc'
const NOT_NOW = [{ type: 'text', text: 'this session cannot take tool calls right now' }]
const INTERRUPTED = [{ type: 'text', text: 'The BroCrew call was interrupted.' }]

function offered(call: AgentToolDefinition['call'], covered = true, name = 'compact_agent') {
  return {
    server: 'brobot',
    tools: [
      {
        name,
        description: 'Compact the current conversation history.',
        input: { agent: z.string() },
        beyondItsRails: covered
          ? 'nothing-its-rails-do-not-cover'
          : 'it-starts-something-outside-this-app',
        call,
      },
    ],
  } satisfies AgentToolset
}

const metadata = (callId: string, turn = 'fictional-turn-1') => ({
  callId,
  'x-codex-turn-metadata': { thread_id: 'fictional-thread', turn_id: turn },
})

/** The real Codex runtime behind a host, in a turn, and a client where Codex was told to dial. */
async function throughTheHost(local: boolean, tools: AgentToolset) {
  const toHost = new PassThrough()
  const toApp = new PassThrough()
  const app = new RemoteLink(toApp, toHost)
  const host = new RemoteLink(toHost, toApp)
  const location = home()
  const wire = new Wire(location)
  const runtime = new CodexRuntime(() => wire)
  const started = vi.spyOn(runtime, 'start')
  const turns = turnOperations({ runtimeFor: () => runtime, onTheAppsMachine: local })
  turns.bind(host)
  const asks = vi.spyOn(host, 'ask')
  const asksOfItsHost = vi.spyOn(app, 'ask')
  const handle = await createRemoteRuntime('codex', app, { onTheAppsMachine: local }).start({
    ...location,
    agentTools: tools,
    approvalMode: 'ask',
    model: 'm',
  })
  const events: RuntimeEvent[] = []
  void (async () => {
    for await (const event of handle.events()) events.push(event)
  })().catch(() => {})
  const client = new Client({ name: 'fictional-native-mcp', version: '1' })
  ends.push(async () => {
    await client.close().catch(() => {})
    await handle.close().catch(() => {})
    app.close()
    host.close()
  })
  const launch = wire.requests.find((one) => one.method === 'thread/start')!.params as {
    config: {
      mcp_servers: Record<string, { url: string; tool_timeout_sec: number; tools: unknown }>
    }
  }
  const endpoint = launch.config.mcp_servers['brobot']!
  const mcp = new StreamableHTTPClientTransport(new URL(endpoint.url))
  await client.connect(mcp)
  await handle.send('work')
  const asked = (operation: string) =>
    asks.mock.calls.some(([op]) => op === `${operation}:${handle.serverSessionKey}`)
  const card = async () => {
    await vi.waitFor(() =>
      expect(events.some((event) => event.type === 'permission_request')).toBe(true),
    )
    return events.find((event) => event.type === 'permission_request')!
  }
  return {
    app,
    wire,
    handle,
    events,
    endpoint,
    client,
    mcp,
    asked,
    /** The endpoint on the app's machine asked the host's check before it ran a tool. */
    checkedAtItsHost: () => asksOfItsHost.mock.calls.some(([op]) => op === 'turn.tool'),
    card,
    onTheHost: started,
    /** The app is gone and another is started: it meets the conversation again on a new link. */
    async appRestarts() {
      app.close()
      const next = { toHost: new PassThrough(), toApp: new PassThrough() }
      const again = new RemoteLink(next.toApp, next.toHost)
      const there = new RemoteLink(next.toHost, next.toApp)
      turns.bind(there)
      const met = await createRemoteRuntime('codex', again, { onTheAppsMachine: local }).reconnect(
        handle.serverSessionKey!,
        tools,
        location.cwd,
      )
      ends.push(async () => {
        await met.session?.close().catch(() => {})
        again.close()
        there.close()
      })
    },
  }
}

const compact = (callId: string) => ({
  name: 'compact_agent',
  arguments: { agent: 'other' },
  _meta: metadata(callId),
})

it.each(HOSTS)('Codex calls its own tools through the host proxy %s', async (_where, local) => {
  const call = vi.fn(async (args: Record<string, unknown>) => ({ text: String(args['agent']) }))
  const { client, endpoint, handle, asked, checkedAtItsHost } = await throughTheHost(
    local,
    offered(call),
  )
  expect(new URL(endpoint.url).pathname).toBe(`/${handle.serverSessionKey}/brobot`)
  // The settings that lift Codex's own cut-off and turn its own prompt off stay as they were.
  expect(endpoint.tool_timeout_sec).toBe(CORE_TOOL_WAIT_SECONDS)
  expect(endpoint.tools).toEqual({ compact_agent: { approval_mode: 'approve' } })
  expect((await client.listTools()).tools.map((one) => one.name)).toEqual(['compact_agent'])
  expect((await client.callTool(compact('first'))).content).toEqual([
    { type: 'text', text: 'other' },
  ])
  expect(call).toHaveBeenCalledWith({ agent: 'other' })
  expect(asked('forward')).toBe(true)
  expect(asked('tool')).toBe(false)
  expect(checkedAtItsHost()).toBe(true)
})

it.each(HOSTS)(
  'Codex is asked before a call beyond its rails, and a denied call does not run %s',
  async (_where, local) => {
    const call = vi.fn(async () => ({ text: 'ran' }))
    const { client, handle, events, card, asked } = await throughTheHost(
      local,
      offered(call, false),
    )
    const denied = client.callTool(compact('denied'))
    const first = await card()
    expect(call).not.toHaveBeenCalled()
    await handle.respondPermission(first.id, { outcome: 'deny' })
    expect((await denied).content).not.toEqual([{ type: 'text', text: 'ran' }])
    expect(call).not.toHaveBeenCalled()
    const allowed = client.callTool(compact('allowed'))
    await vi.waitFor(() =>
      expect(events.filter((event) => event.type === 'permission_request')).toHaveLength(2),
    )
    const second = events.filter((event) => event.type === 'permission_request')[1]!
    await handle.respondPermission(second.id, { outcome: 'allow' })
    expect((await allowed).content).toEqual([{ type: 'text', text: 'ran' }])
    expect(call).toHaveBeenCalledTimes(1)
    expect(asked('tool')).toBe(false)
  },
)

it.each(HOSTS)(
  'Codex is refused a call outside its turn, a repeated one, and one after its turn %s',
  async (_where, local) => {
    const call = vi.fn(async () => ({ text: 'ran' }))
    const { client, wire, onTheHost } = await throughTheHost(local, offered(call))
    const args = { name: 'compact_agent', arguments: { agent: 'other' } }
    expect((await client.callTool(args)).content).toEqual(NOT_NOW)
    expect(
      (await client.callTool({ ...args, _meta: metadata('foreign', 'different-turn') })).content,
    ).toEqual(NOT_NOW)
    expect((await client.callTool(compact('once'))).content).toEqual([
      { type: 'text', text: 'ran' },
    ])
    expect((await client.callTool(compact('once'))).content).toEqual(NOT_NOW)
    wire.finish()
    const there = await onTheHost.mock.results[0]!.value
    await vi.waitFor(() => expect(there.status()).toBe('idle'))
    expect((await client.callTool(compact('late'))).content).toEqual(NOT_NOW)
    expect(call).toHaveBeenCalledTimes(1)
  },
)

it.each(HOSTS)(
  'Codex pairs a message receipt with the completion of the call that sent it %s',
  async (_where, local) => {
    const set = offered(
      async () => ({
        text: 'sent',
        structured: {
          outcome: 'ok',
          delivery: 'sent',
          kind: 'note',
          agent: 'other',
          messageAct: ACT,
        },
      }),
      true,
      'message_agent',
    )
    const { client, wire, events } = await throughTheHost(local, set)
    const result = await client.callTool({
      name: 'message_agent',
      arguments: { agent: 'other' },
      _meta: metadata('message-call'),
    })
    expect(result).toMatchObject({
      content: [{ type: 'text', text: 'sent' }],
      _meta: { 'brobot/message-act': ACT },
    })
    wire.queue.push({
      kind: 'notification',
      method: 'item/completed',
      params: {
        threadId: 'fictional-thread',
        turnId: 'fictional-turn-1',
        item: {
          id: 'message-call',
          type: 'mcpToolCall',
          server: 'brobot',
          tool: 'message_agent',
          arguments: { agent: 'other' },
          status: 'completed',
          durationMs: 1,
          result,
          error: null,
        },
      },
    })
    await vi.waitFor(() =>
      expect(events.some((one) => one.type === 'tool_result' && one.messageAct === ACT)).toBe(true),
    )
  },
)

it.each(HOSTS)(
  'a tool that fails answers Codex as a failed call through the proxy %s',
  async (_where, local) => {
    const { client } = await throughTheHost(
      local,
      offered(async () => {
        throw new Error('fictional failure')
      }),
    )
    expect(await client.callTool(compact('failing'))).toMatchObject({
      content: [{ type: 'text', text: 'compact_agent failed: fictional failure' }],
      isError: true,
    })
  },
)

it.each(HOSTS)(
  'a dropped link answers a running Codex call as interrupted %s',
  async (_where, local) => {
    let running = false
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    ends.push(release)
    const { app, client } = await throughTheHost(
      local,
      offered(async () => {
        running = true
        await held
        return { text: 'finished' }
      }),
    )
    const answer = client.callTool(compact('running'))
    await vi.waitFor(() => expect(running).toBe(true))
    app.close()
    expect(await atOnce(answer)).toMatchObject({ content: INTERRUPTED })
  },
)

it.each(HOSTS)(
  'a dropped link answers a Codex call that waits for its approval as interrupted and closes the card %s',
  async (_where, local) => {
    const call = vi.fn(async () => ({ text: 'must not run' }))
    const { app, client, card, onTheHost } = await throughTheHost(local, offered(call, false))
    const answer = client.callTool(compact('waiting'))
    const open = await card()
    app.close()
    expect(await atOnce(answer)).toMatchObject({ content: INTERRUPTED })
    // On its host the card is closed: an answer that comes for it later is refused, and never runs.
    const there = await onTheHost.mock.results[0]!.value
    await vi.waitFor(async () => {
      await expect(there.respondPermission(open.id, { outcome: 'allow' })).rejects.toThrow()
    })
    expect(call).not.toHaveBeenCalled()
  },
)

it('a call the endpoint of a restarted app does not take goes back as it came, and can be made again', async () => {
  const call = vi.fn(async () => ({ text: 'ran' }))
  const { client, endpoint, appRestarts } = await throughTheHost(false, offered(call))
  await appRestarts()
  // The session the provider held went with the app that quit: its call is not made.
  await expect(client.callTool(compact('again'))).rejects.toMatchObject({ code: 404 })
  expect(call).not.toHaveBeenCalled()
  // Its client starts a new session and makes the same call again, which is checked and runs.
  const fresh = new Client({ name: 'fictional-native-mcp', version: '1' })
  ends.push(() => fresh.close().catch(() => {}))
  await fresh.connect(new StreamableHTTPClientTransport(new URL(endpoint.url)))
  expect((await fresh.callTool(compact('again'))).content).toEqual([{ type: 'text', text: 'ran' }])
  expect(call).toHaveBeenCalledTimes(1)
})

it.each(HOSTS)(
  'Codex is asked before a call beyond its rails that comes in a batch %s',
  async (_where, local) => {
    const call = vi.fn(async () => ({ text: 'ran' }))
    const { handle, endpoint, mcp, card } = await throughTheHost(local, offered(call, false))
    const answered = fetch(endpoint.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-session-id': mcp.sessionId!,
      },
      body: JSON.stringify([
        { jsonrpc: '2.0', id: 71, method: 'tools/call', params: compact('batched') },
        { jsonrpc: '2.0', id: 72, method: 'tools/list' },
      ]),
    }).then(async (reply) => {
      // One reply for the batch: as JSON, or as events that each carry one answer or several.
      const text = await reply.text()
      const sent = /^\s*[[{]/.test(text)
        ? [text]
        : text
            .split(/\r?\n/)
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5))
      return sent.flatMap((one) => JSON.parse(one) as { id: number; result: unknown }[])
    })
    const open = await card()
    expect(call).not.toHaveBeenCalled()
    await handle.respondPermission(open.id, { outcome: 'allow' })
    const answers = await answered
    expect(answers.find((one) => one.id === 71)?.result).toMatchObject({
      content: [{ type: 'text', text: 'ran' }],
    })
    expect(answers.find((one) => one.id === 72)?.result).toMatchObject({
      tools: [{ name: 'compact_agent' }],
    })
    expect(call).toHaveBeenCalledTimes(1)
  },
)

it.each(HOSTS)(
  'a call with arguments its tool does not take is refused before Codex is asked anything %s',
  async (_where, local) => {
    const call = vi.fn(async () => ({ text: 'ran' }))
    const { client, events, checkedAtItsHost } = await throughTheHost(local, offered(call, false))
    expect(
      await client.callTool({
        name: 'compact_agent',
        arguments: { agent: 5 },
        _meta: metadata('invalid'),
      }),
    ).toMatchObject({ isError: true })
    expect(events.some((event) => event.type === 'permission_request')).toBe(false)
    expect(checkedAtItsHost()).toBe(false)
    expect(call).not.toHaveBeenCalled()
  },
)

it('a tool is not run when the check its host had for it is gone', async () => {
  const toHost = new PassThrough()
  const toApp = new PassThrough()
  const app = new RemoteLink(toApp, toHost)
  const host = new RemoteLink(toHost, toApp)
  ends.push(() => {
    app.close()
    host.close()
  })
  turnOperations({ runtimeFor: () => new FakeRuntime('codex') }).bind(host)
  expect(
    await app.ask('turn.tool', {
      key: 'fictional-ended-session',
      id: 'fictional-call',
      name: 'compact_agent',
      arguments: {},
    }),
  ).toEqual({ answer: { text: 'The BroCrew call was interrupted.' } })
})

it('a call its provider already gave up is not asked about and not run', async () => {
  const link = { ask: vi.fn(), tell: vi.fn() }
  const run = vi.fn(async () => ({ text: 'ran' }))
  const given = AbortSignal.abort()
  expect(
    await checkAtTheHost(link as unknown as RemoteLink, 'fictional-key')(
      { name: 'compact_agent', arguments: {}, meta: undefined, signal: given },
      run,
    ),
  ).toEqual({ text: 'The BroCrew call was interrupted.' })
  expect(link.ask).not.toHaveBeenCalled()
  expect(run).not.toHaveBeenCalled()
})

it('a call given up while its host was deciding is not run, and its host is told so', async () => {
  const given = new AbortController()
  const link = {
    tell: vi.fn(),
    ask: vi.fn(async (operation: string) => {
      // The provider gives the call up just as the host lets it through.
      if (operation === 'turn.tool') given.abort()
      return operation === 'turn.tool'
        ? { run: true }
        : { answer: { text: 'this session cannot take tool calls right now' } }
    }),
  }
  const run = vi.fn(async () => ({ text: 'ran' }))
  await checkAtTheHost(link as unknown as RemoteLink, 'fictional-key')(
    { name: 'compact_agent', arguments: {}, meta: undefined, signal: given.signal },
    run,
  )
  expect(run).not.toHaveBeenCalled()
  expect(link.tell).toHaveBeenCalledWith('turn.tool-gone', expect.anything())
  expect(link.ask).toHaveBeenLastCalledWith(
    'turn.ran',
    expect.objectContaining({ error: 'The BroCrew call was interrupted.' }),
  )
})
