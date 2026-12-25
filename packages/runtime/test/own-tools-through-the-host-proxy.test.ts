import { PassThrough } from 'node:stream'
import { request } from 'node:http'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import { RemoteLink } from '@brobot2/shared/remote-link'
import type { AgentToolset } from '../src/agent-tools'
import type { RuntimeEvent } from '../src/events'
import { claudeToolCallLimitMs } from '../src/claude/agent-tools'
import { ClaudeRuntime } from '../src/claude/claude-runtime'
import { createRemoteRuntime, isToldAgain, wasStored } from '../src/remote/runtime'
import { turnOperations } from '../src/remote/server'
import type { AroundToolCall } from '../src/remote/tools'
import type { ForwardedServer } from '../src/remote/forward'
import * as mcpHttp from '../src/agent-mcp-http'
import { FakeRuntime } from './fake-runtime'
import { atOnce, collect, FakeQuery, init, sdkToolCall, toolOpts } from './fake-claude-query'

const CUT_OFF =
  'The connection to BroCrew was lost during this call, so it may or may not have been carried out. ' +
  'Once BroCrew is back, in a minute or later, check before you repeat it.'
const AWAY =
  'BroCrew is not connected right now, so this call was not carried out. It can be back in a minute ' +
  'or much later. Go on without it if you can. If you can’t, try again once in a minute, then end ' +
  'your turn and say what is left.'

const HOSTS = [
  ["on the app's machine", true],
  ['on a server', false],
] as const

const ends: (() => unknown)[] = []
afterEach(async () => {
  vi.useRealTimers()
  for (const end of ends.splice(0).reverse()) await end()
  vi.restoreAllMocks()
})

function links() {
  const [fromApp, toHost] = [new PassThrough(), new PassThrough()]
  const [fromHost, toApp] = [new PassThrough(), new PassThrough()]
  fromApp.pipe(toHost)
  fromHost.pipe(toApp)
  return {
    app: new RemoteLink(toApp, fromApp),
    host: new RemoteLink(toHost, fromHost),
    /** Nothing arrives any more on either side, and the host doesn't notice. */
    loseUnnoticed: () => {
      fromApp.unpipe(toHost)
      fromHost.unpipe(toApp)
    },
  }
}

function endpointCalls() {
  const opened = vi.spyOn(mcpHttp, 'openAgentMcpHttp')
  ends.push(async () => {
    for (const result of opened.mock.results)
      if (result.type === 'return') await result.value.then((endpoint) => endpoint.close())
  })
  return opened
}

async function throughTheHost(
  onTheAppsMachine: boolean,
  tools: AgentToolset,
  around?: AroundToolCall,
) {
  const { app, host, loseUnnoticed } = links()
  const fq = new FakeQuery()
  let options!: Options
  const runtime = new ClaudeRuntime(
    (params) => {
      options = params.options
      fq.cli.listen(params.prompt)
      return fq
    },
    async () => true,
  )
  const turns = turnOperations({ runtimeFor: () => runtime, onTheAppsMachine })
  turns.bind(host)
  const asks = vi.spyOn(host, 'ask')
  const handle = await createRemoteRuntime('claude', app, {
    onTheAppsMachine,
    ...(around === undefined ? {} : { toolCalls: () => around }),
  }).start({
    cwd: '/tmp/x',
    providerHome: '/tmp/x/home',
    approvalMode: 'ask',
    agentTools: tools,
  })
  const events: RuntimeEvent[] = []
  const consumer = collect(handle, events)
  // Losing the link fails the event stream while the tool still gets its interrupted answer.
  void consumer.catch(() => {})
  ends.push(async () => {
    await handle.close().catch(() => {})
    fq.end()
    app.close()
    host.close()
    await consumer.catch(() => {})
  })
  fq.emit(init('fictional-thread', '/tmp/x'))
  await vi.waitFor(() => expect(events.some((one) => one.type === 'session')).toBe(true))
  await handle.send('Work on this turn.')
  const config = options.mcpServers![tools.server]!
  if (config.type !== 'http') throw new Error('Expected the own tools HTTP route')
  const client = new Client({ name: 'fictional-claude', version: '1' })
  ends.push(() => client.close())
  const transport = new StreamableHTTPClientTransport(new URL(config.url))
  await client.connect(transport)
  return { app, handle, client, config, asks, events, options, turns, transport, loseUnnoticed }
}

async function reattach(
  first: Awaited<ReturnType<typeof throughTheHost>>,
  tools: AgentToolset,
  local: boolean,
  servers: () => Promise<readonly ForwardedServer[]> = async () => [],
) {
  const { app, host } = links()
  first.turns.bind(host)
  const again = await createRemoteRuntime('claude', app, { onTheAppsMachine: local }).reconnect(
    first.handle.serverSessionKey,
    tools,
    '/tmp/x',
    { servers, release() {} },
    first.handle,
  )
  ends.push(async () => {
    await again.session?.close()
    app.close()
    host.close()
  })
}

function toolset(call: AgentToolset['tools'][number]['call']): AgentToolset {
  return {
    server: 'brobot',
    instructions: 'The conversation tools.',
    tools: [
      {
        name: 'echo',
        description: 'Repeat the text.',
        input: { text: z.string().default('default text') },
        call,
      },
    ],
  }
}

it.each(HOSTS)(
  "an old thread's dynamic call is run on the app's machine at its host's asking, with no endpoint opened for it %s",
  async (_where, local) => {
    const opened = endpointCalls()
    const { app, host } = links()
    const fake = new FakeRuntime('codex')
    const start = vi.spyOn(fake, 'start')
    const asks = vi.spyOn(host, 'ask')
    turnOperations({ runtimeFor: () => fake, onTheAppsMachine: local }).bind(host)
    const handle = await createRemoteRuntime('codex', app, { onTheAppsMachine: local }).start({
      cwd: '/tmp/x',
      providerHome: '/tmp/x/home',
      agentTools: toolset(async () => ({ text: 'through the relay' })),
      externalMcp: { servers: [{ name: 'outside', url: 'http://127.0.0.1:1/mcp' }] },
    })
    ends.push(async () => {
      await handle.close()
      app.close()
      host.close()
    })
    const tools = start.mock.calls[0]![0].agentTools!
    expect(await tools.tools[0]!.call({ text: 'go' })).toEqual({ text: 'through the relay' })
    expect(asks.mock.calls.some(([op]) => op === `tool:${handle.serverSessionKey}`)).toBe(true)
    // A host of an earlier build, still running, has its arguments checked by the app first.
    const issues = (args: unknown) =>
      host.ask<unknown[]>(`input:${handle.serverSessionKey}`, { name: 'echo', args })
    expect(await issues({ text: 'go' })).toEqual([])
    expect(await issues({ text: 5 })).toHaveLength(1)
    expect(opened).not.toHaveBeenCalled()
    const outside = start.mock.calls[0]![0].externalMcp!.servers[0]!
    const unselected = new URL(outside.via!)
    unselected.pathname = `/${handle.serverSessionKey}/brobot`
    const response = await fetch(unselected, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'fixture', version: '1' },
        },
      }),
    })
    await response.text()
    expect(response.status).toBe(502)
    expect(opened).not.toHaveBeenCalled()
  },
)

it.each(HOSTS)(
  'a disconnected external request gets 404 before its upload finishes %s',
  async (_where, local) => {
    const first = await throughTheHost(
      local,
      toolset(async () => ({ text: 'unused' })),
    )
    first.app.close()
    const url = new URL(first.config.url)
    url.pathname = `/${first.handle.serverSessionKey}/outside`
    let upload!: ReturnType<typeof request>
    const status = new Promise<number | undefined>((resolve, reject) => {
      upload = request(url, { method: 'POST', headers: { 'content-length': '100' } }, (reply) => {
        reply.resume()
        resolve(reply.statusCode)
      })
      upload.on('error', reject)
      upload.write('{')
    })
    ends.push(() => upload.destroy())
    expect(await atOnce(status)).toBe(404)
  },
)

for (const operation of ['launch', 'reconnect'] as const) {
  it.each(HOSTS)(
    `a failed ${operation} setup leaves no own-tools listener %s`,
    async (_where, local) => {
      const opened = endpointCalls()
      const { app, host } = links()
      ends.push(() => {
        app.close()
        host.close()
      })
      const runtime = createRemoteRuntime('claude', app, {
        onTheAppsMachine: local,
        pluginCalls: () => {
          throw new Error('fixture setup failed')
        },
      })
      const tools = toolset(async () => ({ text: 'unused' }))
      const launched =
        operation === 'launch'
          ? runtime.start({ cwd: '/tmp/x', providerHome: '/tmp/x/home', agentTools: tools })
          : runtime.reconnect('fixture-key', tools, '/tmp/x')
      await expect(launched).rejects.toThrow('fixture setup failed')
      expect(opened).not.toHaveBeenCalled()
    },
  )
}

it.each(HOSTS)('Claude calls its own tools through the host proxy %s', async (_where, local) => {
  const call = vi.fn(async (args: Record<string, unknown>) => ({ text: String(args['text']) }))
  const { app, client, config, handle, asks } = await throughTheHost(local, toolset(call))
  const asksOfItsHost = vi.spyOn(app, 'ask')
  expect(new URL(config.url).pathname).toBe(`/${handle.serverSessionKey}/brobot`)
  expect(config.timeout).toBe(claudeToolCallLimitMs())
  expect((await client.listTools()).tools.map((one) => one.name)).toEqual(['echo'])
  expect(await client.callTool({ name: 'echo', arguments: {} })).toEqual({
    content: [{ type: 'text', text: 'default text' }],
  })
  expect(call).toHaveBeenCalledWith({ text: 'default text' })
  expect(asks.mock.calls.some(([op]) => op === `forward:${handle.serverSessionKey}`)).toBe(true)
  expect(asks.mock.calls.some(([op]) => op === `tool:${handle.serverSessionKey}`)).toBe(false)
  // Claude gives its host no check of its own, so its endpoint asks the host nothing.
  expect(asksOfItsHost.mock.calls.some(([op]) => op === 'turn.tool')).toBe(false)
})

it.each(HOSTS)(
  'keeps the existing own-tool wrapper and message receipt through the proxy %s',
  async (_where, local) => {
    const act = 'message_act_01234567-0123-4123-8123-0123456789ab'
    const call = vi.fn(async () => ({
      text: 'sent',
      structured: {
        outcome: 'ok',
        delivery: 'sent',
        kind: 'note',
        agent: 'helper',
        messageAct: act,
      },
    }))
    const around: AroundToolCall = async (name, args, run) => {
      expect(name).toBe('message_agent')
      const answer = await run({ ...args, path: '/mac/copied.txt' })
      return { ...answer, text: `${answer.text}, with the returned path copied` }
    }
    const { client } = await throughTheHost(
      local,
      {
        server: 'brobot',
        tools: [
          {
            name: 'message_agent',
            description: 'Deliver a note.',
            input: { path: z.string() },
            call,
          },
        ],
      },
      around,
    )
    expect(
      await client.callTool({ name: 'message_agent', arguments: { path: '/server/notes.txt' } }),
    ).toEqual({
      content: [{ type: 'text', text: 'sent, with the returned path copied' }],
      _meta: { 'brobot/message-act': act },
    })
    expect(call).toHaveBeenCalledWith({ path: '/mac/copied.txt' })
  },
)

it.each(HOSTS)(
  'a dropped Mac link says that an own tool call may have been carried out %s',
  async (_where, local) => {
    let started = false
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const { app, client } = await throughTheHost(
      local,
      toolset(async () => {
        started = true
        await held
        return { text: 'finished' }
      }),
    )
    ends.push(release)
    const answer = client.callTool({ name: 'echo', arguments: {} })
    await vi.waitFor(() => expect(started).toBe(true))
    app.close()
    expect(await answer).toEqual({
      content: [{ type: 'text', text: CUT_OFF }],
    })
  },
)

it.each(HOSTS)(
  'an own tool call waits past 120 seconds with the same provider setting %s',
  async (_where, local) => {
    let started = false
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const { client, config } = await throughTheHost(
      local,
      toolset(async () => {
        started = true
        await held
        return { text: 'finished' }
      }),
    )
    ends.push(release)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let settled = false
    const answer = client.callTool({ name: 'echo', arguments: {} }, undefined, {
      timeout: config.timeout,
    })
    void answer.then(
      () => (settled = true),
      () => (settled = true),
    )
    await vi.waitFor(() => expect(started).toBe(true))
    await vi.advanceTimersByTimeAsync(120_001)
    expect(settled).toBe(false)
    release()
    vi.useRealTimers()
    expect(await answer).toEqual({ content: [{ type: 'text', text: 'finished' }] })
  },
)

it.each(HOSTS)(
  'the existing own-tools connection works again after the Mac link returns %s',
  async (_where, local) => {
    const tools = toolset(async (args) => ({ text: String(args['text']) }))
    const first = await throughTheHost(local, tools)
    const mcpSession = first.transport.sessionId
    expect(mcpSession).toBeTypeOf('string')
    expect(await first.client.callTool({ name: 'echo', arguments: { text: 'before' } })).toEqual({
      content: [{ type: 'text', text: 'before' }],
    })
    first.app.close()
    await reattach(first, tools, local)
    expect(await first.client.callTool({ name: 'echo', arguments: { text: 'after' } })).toEqual({
      content: [{ type: 'text', text: 'after' }],
    })
    expect(first.transport.sessionId).toBe(mcpSession)
  },
)

it.each(HOSTS)(
  'an own call while no app is connected hears that nothing was done, and keeps its MCP session %s',
  async (_where, local) => {
    const tools = toolset(async () => ({ text: 'answered' }))
    const first = await throughTheHost(local, tools)
    const session = first.transport.sessionId
    first.app.close()
    for (let again = 0; again < 2; again += 1)
      expect(await first.client.callTool({ name: 'echo', arguments: {} })).toEqual({
        content: [{ type: 'text', text: AWAY }],
      })
    expect(first.transport.sessionId).toBe(session)
    await reattach(first, tools, local)
    expect(await first.client.callTool({ name: 'echo', arguments: {} })).toEqual({
      content: [{ type: 'text', text: 'answered' }],
    })
    expect(first.transport.sessionId).toBe(session)
  },
)

it.each(HOSTS)(
  'calls that went into a link nobody knew was lost end once the Mac is back %s',
  async (_where, local) => {
    const call = vi.fn(async () => ({ text: 'answered' }))
    const tools = toolset(call)
    const first = await throughTheHost(local, tools)
    first.loseUnnoticed()
    const own = first.client.callTool({ name: 'echo', arguments: {} })
    const outside = new URL(first.config.url)
    outside.pathname = `/${first.handle.serverSessionKey}/outside`
    const another = fetch(outside, { method: 'POST', body: '{}' }).then(
      (reply) => reply.status,
      () => 'ended',
    )
    const tool = '"tools/call"'
    const left = () =>
      first.asks.mock.calls.flatMap(([, asked]) => {
        const { server, body = '' } = asked as { server?: string; body?: string }
        if (server === 'outside') return ['outside']
        return Buffer.from(body, 'base64').toString().includes(tool) ? ['own'] : []
      })
    await vi.waitFor(() => expect(left().sort()).toEqual(['outside', 'own']))
    first.app.close()
    await reattach(first, tools, local)
    expect(await atOnce(own)).toEqual({
      content: [{ type: 'text', text: CUT_OFF }],
    })
    expect(await atOnce(another)).toBe('ended')
    expect(call).not.toHaveBeenCalled()
    expect(await first.client.callTool({ name: 'echo', arguments: {} })).toEqual({
      content: [{ type: 'text', text: 'answered' }],
    })
  },
)

it.each(HOSTS)(
  'a call being answered goes on while another conversation is met again %s',
  async (_where, local) => {
    const first = links()
    const fake = new FakeRuntime('codex')
    const start = vi.spyOn(fake, 'start')
    const turns = turnOperations({ runtimeFor: () => fake, onTheAppsMachine: local })
    turns.bind(first.host)
    let started = false
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const tools = toolset(async () => {
      started = true
      await held
      return { text: 'finished' }
    })
    const before = createRemoteRuntime('codex', first.app, { onTheAppsMachine: local })
    const launch = { cwd: '/tmp/x', providerHome: '/tmp/x/home', agentTools: tools }
    const [asking, other] = [await before.start(launch), await before.start(launch)]
    const address = await start.mock.calls[0]![0].agentTools!.atHost!()
    first.loseUnnoticed()
    first.app.close()
    const next = links()
    turns.bind(next.host)
    const after = createRemoteRuntime('codex', next.app, { onTheAppsMachine: local })
    const meet = (handle: typeof asking) =>
      after.reconnect(handle.serverSessionKey, tools, '/tmp/x', undefined, handle)
    const met = [await meet(asking)]
    const client = new Client({ name: 'fictional-codex', version: '1' })
    ends.push(async () => {
      release()
      await client.close()
      for (const { session } of met) await session?.close()
      for (const link of [first, next]) {
        link.app.close()
        link.host.close()
      }
    })
    await client.connect(new StreamableHTTPClientTransport(new URL(address)))
    const answer = client.callTool({ name: 'echo', arguments: {} })
    await vi.waitFor(() => expect(started).toBe(true))
    met.push(await meet(other))
    expect(await atOnce(answer)).toBe('still pending')
    release()
    expect(await answer).toEqual({ content: [{ type: 'text', text: 'finished' }] })
  },
)

it.each(HOSTS)(
  'a call being answered goes on while an event finds no room, however often it is told again %s',
  async (_where, local) => {
    const { app, host } = links()
    const fake = new FakeRuntime('codex')
    const start = vi.spyOn(fake, 'start')
    turnOperations({ runtimeFor: () => fake, onTheAppsMachine: local }).bind(host)
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const call = vi.fn(async () => {
      await held
      return { text: 'finished' }
    })
    const tools = toolset(call)
    const runtime = createRemoteRuntime('codex', app, { onTheAppsMachine: local })
    let handle = await runtime.start({
      cwd: '/tmp/x',
      providerHome: '/tmp/x/home',
      agentTools: tools,
    })
    const client = new Client({ name: 'fictional-codex', version: '1' })
    ends.push(async () => {
      release()
      await client.close()
      await handle.close()
      app.close()
      host.close()
    })
    const address = await start.mock.calls[0]![0].agentTools!.atHost!()
    await client.connect(new StreamableHTTPClientTransport(new URL(address)))
    const answer = client.callTool({ name: 'echo', arguments: {} })
    await vi.waitFor(() => expect(call).toHaveBeenCalledOnce())
    const there = await start.mock.results[0]!.value
    // A running turn, so that its host keeps the conversation.
    there.holdNextTurn()
    await handle.send('Work.')
    there['push']({ type: 'assistant_message', text: 'no room for this' })
    let unwritten: RuntimeEvent | undefined
    for await (const event of handle.events()) {
      if (event.type === 'assistant_message') {
        unwritten = event
        break
      }
      wasStored(event)
    }
    const releases = vi.fn()
    for (let look = 0; look < 2; look += 1) {
      expect(isToldAgain(unwritten!)).toBe(true)
      // Asked first, as the app does, so the refusal is there before what follows.
      expect((await runtime.checkStatus(handle.serverSessionKey)).status).toBe('working')
      const reaches = { servers: async () => [], release: releases }
      const again = await runtime.reconnect(
        handle.serverSessionKey,
        tools,
        '/tmp/x',
        reaches,
        handle,
      )
      expect(again.events).toMatchObject([{ text: 'no room for this' }])
      unwritten = again.events![0]
      handle = again.session!
      expect(releases).toHaveBeenCalledTimes(look + 1)
    }
    wasStored(unwritten!)
    expect(await atOnce(answer)).toBe('still pending')
    release()
    const finished = { content: [{ type: 'text', text: 'finished' }] }
    expect(await answer).toEqual(finished)
    expect(call).toHaveBeenCalledOnce()
    expect(await client.callTool({ name: 'echo', arguments: {} })).toEqual(finished)
  },
)

it.each(HOSTS)(
  'an own call after reconnect does not wait for plugin discovery %s',
  async (_where, local) => {
    const tools = toolset(async () => ({ text: 'answered' }))
    const first = await throughTheHost(local, tools)
    first.app.close()
    let release!: (value: readonly ForwardedServer[]) => void
    const plugins = new Promise<readonly ForwardedServer[]>((resolve) => (release = resolve))
    const read = vi.fn(() => plugins)
    await reattach(first, tools, local, read)
    ends.push(() => release([]))
    const answer = first.client.callTool({ name: 'echo', arguments: {} })
    expect(await atOnce(answer)).toEqual({ content: [{ type: 'text', text: 'answered' }] })
    expect(read).not.toHaveBeenCalled()
  },
)

it.each(HOSTS)(
  'Claude runs a call of its own toolset without asking, whatever its arguments say %s',
  async (_where, local) => {
    const call = vi.fn(async () => ({ text: 'ran' }))
    const { client, options, events } = await throughTheHost(local, {
      server: 'brobot',
      tools: [
        {
          name: 'act',
          description: 'Act, optionally interrupting work.',
          input: { interrupt: z.boolean() },
          call,
        },
      ],
    })
    for (const interrupt of [false, true]) {
      const args = { interrupt }
      const decision = await sdkToolCall(
        options,
        'mcp__brobot__act',
        args,
        toolOpts(`${interrupt}`),
      )
      expect(decision).toMatchObject({ behavior: 'allow' })
      expect(await client.callTool({ name: 'act', arguments: args })).toEqual({
        content: [{ type: 'text', text: 'ran' }],
      })
    }
    expect(call).toHaveBeenCalledTimes(2)
    expect(events.some((one) => one.type === 'permission_request')).toBe(false)
  },
)
