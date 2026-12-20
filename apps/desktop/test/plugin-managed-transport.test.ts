import { createPrivatePluginPort } from '../src/main/plugins/managed-transport'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { claudeMcpServersFor } from '../../../packages/runtime/src/claude/agent-tools'
import { withManagedPluginMcp } from '../../../packages/runtime/src/managed-plugin-mcp'
import {
  noPrivateCredential,
  pluginProviderFixture,
  PLUGIN_MARKER,
} from './fixtures/plugin-provider-fixture'

const cleanup: Array<() => Promise<unknown>> = []

it('supplies the real calling conversation and replaces caller-supplied identity metadata', async () => {
  let observed: unknown
  const f = await pluginProviderFixture({
    onCall: (params) => {
      observed = params._meta
    },
  })
  cleanup.push(() => f.close())
  const caller = {
    workspace: 'fictional-workspace',
    conversation: 'sess_real',
    label: 'Real conversation',
  }
  const client = await connect(await f.route('caller-context', caller))
  await client.callTool({
    name: 'echo',
    arguments: { profile: 'fern' },
    _meta: { 'brocrew/conversation': { ...caller, conversation: 'sess_someone_else' } },
  })
  expect(observed).toMatchObject({ 'brocrew/conversation': caller })
})
it('supplies the calling agent and replaces an agent the caller invented', async () => {
  let observed: unknown
  const f = await pluginProviderFixture({
    onCall: (params) => {
      observed = params._meta
    },
  })
  cleanup.push(() => f.close())
  const caller = {
    workspace: 'fictional-workspace',
    conversation: 'sess_real',
    label: 'Real conversation',
    agent: { slug: 'fictional-reader', name: 'Fictional Reader' },
  }
  const client = await connect(await f.route('caller-agent', caller))
  await client.callTool({
    name: 'echo',
    arguments: { profile: 'fern' },
    _meta: {
      'brocrew/conversation': { ...caller, agent: { slug: 'someone-else', name: 'Someone' } },
    },
  })
  const { agent, ...conversation } = caller
  expect(observed).toMatchObject({
    'brocrew/conversation': conversation,
    'brocrew/caller-agent': agent,
  })
  expect((observed as Record<string, unknown>)['brocrew/conversation']).not.toHaveProperty('agent')
})
afterEach(async () => {
  vi.useRealTimers()
  for (const close of cleanup.splice(0).reverse()) await close()
})
async function fixture(secondTool = false) {
  const f = await pluginProviderFixture({ secondTool })
  cleanup.push(() => f.close())
  return f
}
async function connect(route: { server: { url: string; capability: string } }, name = 'fictional') {
  const client = new Client({ name, version: '1' })
  cleanup.push(() => client.close())
  client.onerror = () => undefined
  await client.connect(
    new StreamableHTTPClientTransport(new URL(route.server.url), {
      requestInit: { headers: { Authorization: `Bearer ${route.server.capability}` } },
    }),
  )
  return client
}
async function caller(f: Awaited<ReturnType<typeof fixture>>) {
  const route = await f.route('progress-caller')
  const client = await connect(route, 'progress-caller')
  return { client, route }
}

it('forwards package tool metadata through the actual MCP tools/list route', async () => {
  const metadata = {
    title: 'Package echo',
    annotations: { readOnlyHint: true, idempotentHint: true },
    outputSchema: { type: 'object', properties: { value: { type: 'string' } } },
    icons: [{ src: 'https://example.invalid/echo.svg', mimeType: 'image/svg+xml' }],
    _meta: { fictional: { category: 'package-owned' } },
  }
  const f = await pluginProviderFixture({ toolMetadata: metadata })
  cleanup.push(() => f.close())
  const client = await connect(await f.route('metadata-caller'))
  const { tools } = await client.listTools()
  expect(tools).toHaveLength(1)
  expect(tools[0]).toMatchObject({ name: 'echo', ...metadata })
  expect(tools[0]).not.toHaveProperty('namespace')
  expect(tools[0]).not.toHaveProperty('qualifiedName')
})

it('forwards nested request metadata and downstream progress beyond elapsed deadlines', async () => {
  let observed: unknown
  const metadata = { fictional: { nested: ['one', { two: 2 }] } }
  const f = await pluginProviderFixture({
    onCall: (params) => {
      observed = params._meta
    },
  })
  cleanup.push(() => f.close())
  const { client } = await caller(f)
  f.reply('controlled')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const received: number[] = []
  let seen!: () => void
  const pending = client.callTool(
    { name: 'echo', arguments: { profile: 'fern' }, _meta: metadata },
    undefined,
    {
      resetTimeoutOnProgress: true,
      onprogress: (value) => {
        received.push(value.progress)
        seen()
      },
    },
  )
  void pending.catch(() => undefined)
  await f.admission
  expect(f.requestedProgress()).toBe(true)
  expect(observed).toMatchObject(metadata)
  expect(observed).toHaveProperty('progressToken')
  for (const value of [1, 2, 3, 4]) {
    await vi.advanceTimersByTimeAsync(35_000)
    const notification = new Promise<void>((resolve) => {
      seen = resolve
    })
    await f.progress(value)
    await notification
    expect(received).toContain(value)
  }
  f.complete()
  await expect(pending).resolves.toMatchObject({ content: [{ text: PLUGIN_MARKER }] })
  expect(received).toEqual([1, 2, 3, 4])
  expect(f.broker.status().available).toBe(true)
})

it('keeps the same route usable after an SDK idle timeout without claiming remote completion', async () => {
  const f = await fixture(true)
  const { client } = await caller(f)
  f.reply('controlled')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const pending = client.callTool({ name: 'echo', arguments: { profile: 'fern' } }, undefined, {
    timeout: 180_000,
  })
  void pending.catch(() => undefined)
  await f.admission
  await vi.advanceTimersByTimeAsync(60_001)
  await expect(pending).resolves.toMatchObject({
    isError: true,
    content: [
      {
        text: expect.stringContaining(
          'Tool echo took too long; completion is unknown. The operation may still be running.',
        ),
      },
    ],
  })
  await expect(pending).resolves.toMatchObject({
    content: [{ text: expect.stringContaining('Request timed out') }],
  })
  expect(f.broker.status().available).toBe(true)
  expect(f.broker.owner.hasCompletionProof()).toBe(false)
  f.reply('normal')
  await expect(
    client.callTool({ name: 'other', arguments: { profile: 'fern' } }),
  ).resolves.toMatchObject({ content: [{ text: PLUGIN_MARKER }] })
  expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['echo', 'other'])
  f.broker.owner.invalidate()
  expect(f.broker.owner.hasCompletionProof()).toBe(false)
  f.complete()
})
for (const provider of ['claude', 'codex'] as const) {
  it(`${provider} configuration discovers and calls through an authenticated SSE broker stream`, async () => {
    const f = await fixture(),
      route = await f.route(provider)
    const config =
      provider === 'claude'
        ? claudeMcpServersFor(undefined, [], [route.server])
        : withManagedPluginMcp({}, [route.server]).mcp_servers
    noPrivateCredential(config, f.credential)
    const entry = (
      config as Record<
        string,
        { url: string; headers?: Record<string, string>; http_headers?: Record<string, string> }
      >
    )[route.server.name]!
    const contentTypes: string[] = []
    const client = new Client({ name: `fictional-${provider}`, version: '1' })
    cleanup.push(() => client.close())
    client.onerror = () => undefined
    await client.connect(
      new StreamableHTTPClientTransport(new URL(entry.url), {
        requestInit: { headers: entry.headers ?? entry.http_headers },
        fetch: async (url, init) => {
          const response = await fetch(url, init)
          contentTypes.push(response.headers.get('content-type') ?? '')
          return response
        },
      }),
    )
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['echo'])
    const result = await client.callTool({ name: 'echo', arguments: { profile: 'fern' } })
    expect(result).toMatchObject({ content: [{ type: 'text', text: PLUGIN_MARKER }] })
    expect(contentTypes).toContain('text/event-stream')
    expect(f.seen).toEqual([{ method: 'tools/call', authenticated: true }])
    noPrivateCredential([result, f.audit], f.credential)
  })
}
it('releases dispatch after a real downstream reply when client close fails', async () => {
  const f = await fixture(true)
  const { client } = await caller(f)
  const unclosed: Client[] = []
  const close = vi.spyOn(Client.prototype, 'close').mockImplementationOnce(function (this: Client) {
    unclosed.push(this)
    return Promise.reject(new Error('fictional close failure'))
  })
  try {
    await expect(
      client.callTool({ name: 'echo', arguments: { profile: 'fern' } }),
    ).resolves.toMatchObject({
      isError: true,
      content: [
        { text: 'Tool echo failed: downstream; completion is unknown. fictional close failure' },
      ],
    })
    expect(f.broker.status()).toMatchObject({
      available: true,
      executing: false,
      awaitingQuiescence: true,
    })
  } finally {
    close.mockRestore()
    await Promise.all(unclosed.map((one) => one.close()))
  }
  await expect(
    client.callTool({ name: 'other', arguments: { profile: 'fern' } }),
  ).resolves.toMatchObject({ content: [{ text: PLUGIN_MARKER }] })
  expect(f.broker.status().unknownCalls).toHaveLength(1)
})
describe('authenticated broker boundaries', () => {
  it('rejects no token, wrong token, wrong route, Origin and a token for another caller', async () => {
    const f = await fixture(),
      a = await f.route('willow'),
      b = await f.route('birch')
    for (const headers of [
      {},
      { Authorization: 'Bearer wrong' },
      { Authorization: `Bearer ${b.server.capability}` },
    ]) {
      const response = await fetch(a.server.url, { method: 'POST', headers, body: '{}' })
      expect(response.status).toBe(401)
      await response.body?.cancel()
    }
    const headers = { Authorization: `Bearer ${a.server.capability}` }
    const origin = await fetch(a.server.url, {
      method: 'POST',
      headers: { ...headers, Origin: 'https://fictional.invalid' },
      body: '{}',
    })
    expect(origin.status).toBe(403)
    await origin.body?.cancel()
    const admin = await fetch(a.server.url.replace('/mcp', '/admin'), {
      method: 'POST',
      headers,
      body: '{}',
    })
    expect(admin.status).toBe(403)
    await admin.body?.cancel()
    expect(f.seen).toEqual([])
  })
  it('denies a revoked capability even with its former bearer', async () => {
    const f = await fixture(),
      route = await f.route('willow')
    f.broker.owner.revoke(route.agent)
    const response = await fetch(route.server.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${route.server.capability}` },
      body: '{}',
    })
    expect(response.status).toBe(401)
    await response.body?.cancel()
  })
  it('preserves package-owned refusal results and leaves unsupported surfaces absent', async () => {
    const f = await fixture(),
      client = await connect(await f.route('willow'))
    f.allow(false)
    expect((await client.callTool({ name: 'echo', arguments: { profile: 'fern' } })).isError).toBe(
      true,
    )
    await expect(client.listResources()).rejects.toThrow()
    await expect(client.listPrompts()).rejects.toThrow()
    expect(f.seen).toEqual([{ method: 'tools/call', authenticated: true }])
  })
})

it('does not invent remote quiescence when an authenticated stream is cancelled', async () => {
  const f = await fixture(),
    route = await f.route('willow')
  f.reply('hold')
  const client = await connect(route)
  const controller = new AbortController()
  const pending = client.callTool({ name: 'echo', arguments: { profile: 'fern' } }, undefined, {
    signal: controller.signal,
  })
  void pending.catch(() => undefined)
  await vi.waitFor(() => expect(f.seen.length).toBe(1))
  controller.abort()
  await expect(pending).rejects.toThrow()
  await vi.waitFor(() => expect(f.broker.status().awaitingQuiescence).toBe(true))
  expect(f.broker.status().available).toBe(true)
  expect(f.broker.owner.hasCompletionProof()).toBe(false)
  expect(f.seen).toHaveLength(1)
  noPrivateCredential(f.audit, f.credential)
})

it('releases a broker slot only after each of 65 cancelled plugin waits ends', async () => {
  const f = await pluginProviderFixture({ completionReceipts: true })
  cleanup.push(() => f.close())
  f.reply('cancelled-wait')
  const { client } = await caller(f)
  for (let index = 0; index < 65; index++) {
    const controller = new AbortController()
    const pending = client.callTool({ name: 'echo', arguments: { profile: 'fern' } }, undefined, {
      signal: controller.signal,
    })
    void pending.catch(() => undefined)
    await vi.waitFor(() =>
      expect(f.seen.filter((one) => one.method === 'tools/call')).toHaveLength(index + 1),
    )
    controller.abort()
    await pending.catch(() => undefined)
    await vi.waitFor(() => expect(f.broker.status().awaitingQuiescence).toBe(false))
    expect(f.broker.status().unknownCalls).toEqual([])
  }
  f.reply('normal')
  await expect(
    client.callTool({ name: 'echo', arguments: { profile: 'fern' } }),
  ).resolves.toMatchObject({
    content: [{ text: PLUGIN_MARKER }],
  })
}, 30_000)

it('keeps a cancelled call uncertain while its plugin callback is still running', async () => {
  const f = await pluginProviderFixture({ completionReceipts: true })
  cleanup.push(() => f.close())
  f.reply('cancelled-controlled')
  const { client } = await caller(f)
  const controller = new AbortController()
  const pending = client.callTool({ name: 'echo', arguments: { profile: 'fern' } }, undefined, {
    signal: controller.signal,
  })
  void pending.catch(() => undefined)
  await vi.waitFor(() => expect(f.seen).toHaveLength(1))
  controller.abort()
  await pending.catch(() => undefined)
  await f.admission
  expect(f.broker.status().awaitingQuiescence).toBe(true)
  f.complete()
  await vi.waitFor(() => expect(f.broker.status().awaitingQuiescence).toBe(false))
  expect(f.broker.status().unknownCalls).toEqual([])
})

it('delivers the failed call before closing its route while retaining unknown remote quiescence', async () => {
  const f = await fixture(),
    route = await f.route('willow')
  f.reply('hold')
  const client = await connect(route)
  const pending = client
    .callTool({ name: 'echo', arguments: { profile: 'fern' } }, undefined, { timeout: 1500 })
    .catch(() => ({ lost: true }))
  await vi.waitFor(() => expect(f.seen).toHaveLength(1))
  await route.close()
  const reply = await pending
  expect(reply).toMatchObject({ isError: true })
  await vi.waitFor(() => expect(f.broker.status().available).toBe(true))
  expect(f.broker.status().awaitingQuiescence).toBe(true)
  expect(f.broker.owner.hasCompletionProof()).toBe(false)
  noPrivateCredential([reply, f.audit], f.credential)
})

it('keeps malformed downstream configuration errors closed', () => {
  const credential = 'fictional-private-'.repeat(4)
  let error: unknown
  try {
    createPrivatePluginPort({ url: `invalid ${credential}`, credential })
  } catch (caught) {
    error = caught
  }
  expect((error as Error).message === 'Plugin unavailable. Try again.').toBe(true)
  noPrivateCredential(String(error), credential)
})

it('records a closed connect-failure reason without arguments, credentials or raw transport errors', async () => {
  const reasons: string[] = []
  const port = createPrivatePluginPort({
    url: 'http://127.0.0.1:1/mcp',
    credential: 'a'.repeat(64),
    diagnostic: (reason) => reasons.push(reason),
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw Object.assign(new Error('fictional-private-page-body'), {
        cause: { code: 'ECONNRESET' },
      })
    }),
  )
  try {
    const execution = port.tool(
      {
        identity: {
          pluginId: 'chrome',
          installId: 'fictional',
          epoch: 'one',
          workspaceId: 'fictional',
          incarnation: 'one',
        },
        name: 'echo',
        input: { private: 'fictional-private-argument' },
      },
      new AbortController().signal,
    )
    await expect(execution.result).resolves.toMatchObject({
      ok: false,
      cause: 'connection-failed',
      error: expect.any(Error),
    })
    await expect(execution.quiescent).resolves.toBeUndefined()
    expect(execution.dispatched).toBe(false)
    expect(reasons).toContain('transport-connect-failed')
    expect(reasons).toContain('transport-connection-reset')
    expect(JSON.stringify(reasons)).not.toMatch(/fictional-private|aaaaaaaa/)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('does not diagnose successful calls as failures when their per-call MCP streams close', async () => {
  const reasons: string[] = []
  const f = await pluginProviderFixture({ diagnostic: (reason) => reasons.push(reason) })
  cleanup.push(() => f.close())
  const client = await connect(await f.route('fictional-diagnostic'))
  expect(await client.callTool({ name: 'echo', arguments: { profile: 'fern' } })).toMatchObject({
    content: [{ text: PLUGIN_MARKER }],
  })
  await new Promise<void>((resolve) => setTimeout(resolve, 50))
  expect(reasons).toEqual([])
})

it('still diagnoses an actual failed call even though its MCP client also closes', async () => {
  const reasons: string[] = []
  const f = await pluginProviderFixture({ diagnostic: (reason) => reasons.push(reason) })
  cleanup.push(() => f.close())
  f.reply('error')
  const client = await connect(await f.route('fictional-failed'))
  const result = await client.callTool({ name: 'echo', arguments: { profile: 'fern' } })
  expect(result).toMatchObject({ isError: true })
  expect(result).toMatchObject({
    content: [{ text: expect.stringContaining('fictional upstream failure: page crashed') }],
  })
  expect(result).toMatchObject({
    content: [{ text: expect.stringContaining('completion is unknown') }],
  })
  expect(f.broker.status().available).toBe(true)
  expect(f.broker.owner.hasCompletionProof()).toBe(false)
  expect(JSON.stringify(f.audit)).not.toContain('fictional upstream failure')
  expect(reasons).toContain('transport-call-failed')
  noPrivateCredential([result, f.audit], f.credential)
})

it('delivers the real plugin tool error through the agent MCP route', async () => {
  const reasons: string[] = []
  const f = await pluginProviderFixture({ diagnostic: (reason) => reasons.push(reason) })
  cleanup.push(() => f.close())
  f.reply('tool-error')
  const client = await connect(await f.route('fictional-window-timeout'))
  expect(await client.callTool({ name: 'echo', arguments: { profile: 'fern' } })).toMatchObject({
    isError: true,
    content: [{ type: 'text', text: 'Error: window operation timed out' }],
  })
  expect(reasons).toContain('tool-error')
  expect(f.broker.status().available).toBe(true)
})

it('passes requests over 64 KiB and responses over 8 MiB through the MCP transport', async () => {
  const replyText = 'fictional reply '.repeat(600_000)
  const f = await pluginProviderFixture({ replyText })
  cleanup.push(() => f.close())
  const { client } = await caller(f)
  const result = await client.callTool({
    name: 'echo',
    arguments: { profile: 'fern', payload: 'x'.repeat(65536) },
  })
  expect(result).toMatchObject({ content: [{ type: 'text', text: replyText }] })
  expect(result.isError).not.toBe(true)
  expect(f.broker.status().available).toBe(true)
})

it('forwards the complete SDK tool result through the broker and agent route', async () => {
  const result = {
    content: [
      { type: 'text' as const, text: 'fictional complete result', annotations: { priority: 0.7 } },
    ],
    structuredContent: { page: { title: 'fictional page' }, rows: [1, 2, 3] },
    isError: true,
    _meta: { fixture: true, nested: { retained: ['one', 'two'] } },
  }
  const f = await pluginProviderFixture({ result })
  cleanup.push(() => f.close())
  const { client } = await caller(f)
  expect(await client.callTool({ name: 'echo', arguments: { profile: 'fern' } })).toEqual(result)
})
