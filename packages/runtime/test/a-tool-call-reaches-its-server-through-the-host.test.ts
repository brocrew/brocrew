import { CORE_TOOL_WAIT_SECONDS } from '../src/codex/core-tool-deadline'
import { claudeToolCallLimitMs } from '../src/claude/agent-tools'
import { randomUUID } from 'node:crypto'
import {
  createServer,
  request,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http'
import type { AddressInfo } from 'node:net'
import { PassThrough, Transform } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { managedPluginHttpServers, type ManagedPluginMcpServer } from '../src/managed-plugin-mcp'
import { claudeMcpServersFor } from '../src/claude/agent-tools'
import { codexExternalMcpConfig } from '../src/codex/external-mcp'
import type { ForwardedServer, PluginCallFiles } from '../src/remote/forward'
import { createRemoteRuntime } from '../src/remote/runtime'
import { turnOperations } from '../src/remote/server'
import type { ExternalMcpReach } from '../src/external-mcp'
import { FakeRuntime } from './fake-runtime'
import type { SessionHandle, StartOptions } from '../src/runtime'

/**
 * A provider reaches the plugin tools and the person's own servers through its agent host's proxy,
 * on the app's machine and on a server, and gets what it would get from them directly: the
 * listing, every result, progress in order, cancellation, sessions and their event streams, and no
 * time limit. For an agent on a server, the files a plugin call names are carried as well.
 */

/** Where the agent's host runs; the flag is the host's own `onTheAppsMachine`. */
const HOSTS = [
  ["on the app's machine", true],
  ['on a server', false],
] as const

const ends: (() => unknown)[] = []
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end()
})

async function listen(handler: (incoming: IncomingMessage, reply: ServerResponse) => void) {
  const server: Server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  ends.push(() => {
    server.closeAllConnections()
    return new Promise((resolve) => server.close(resolve))
  })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`
}

const CAPABILITY = 'c'.repeat(64)

/**
 * Shaped like a plugin's broker route: stateless, behind a bearer capability, and cancelling a
 * held call itself when a later request cancels it, as the broker does.
 */
async function aPlugin(answersInJson = false, capability = CAPABILITY) {
  const seen: string[] = []
  const authorizations: (string | undefined)[] = []
  const held = new Map<string | number, () => void>()
  const url = await listen(async (incoming, reply) => {
    authorizations.push(incoming.headers.authorization)
    if (incoming.headers.authorization !== `Bearer ${capability}`) {
      reply.writeHead(401).end()
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of incoming) chunks.push(chunk as Buffer)
    // A GET for the event stream or a DELETE that closes the session carries no body.
    const body =
      chunks.length === 0
        ? undefined
        : (JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            method?: string
            params?: { requestId?: string | number }
          })
    if (body?.method === 'notifications/cancelled') {
      held.get(body.params!.requestId!)?.()
      reply.writeHead(202).end()
      return
    }
    reply.on('close', () => {
      if (!reply.writableEnded) seen.push('the reply was closed early')
    })
    const mcp = new McpServer({ name: 'plugin-fictional', version: '1' })
    mcp.registerTool('echo', { inputSchema: { text: z.string() } }, async ({ text }) => ({
      content: [{ type: 'text', text }],
    }))
    mcp.registerTool('picture', {}, async () => ({
      content: [
        {
          type: 'image',
          data: Buffer.from('fictional png').toString('base64'),
          mimeType: 'image/png',
        },
      ],
    }))
    mcp.registerTool('counted', { inputSchema: {} }, async (_args, extra) => {
      for (let progress = 1; progress <= 3; progress++) {
        await extra.sendNotification({
          method: 'notifications/progress',
          params: { progressToken: extra._meta!.progressToken!, progress, total: 3 },
        })
      }
      return { content: [{ type: 'text', text: 'counted' }] }
    })
    mcp.registerTool('held', { inputSchema: {} }, async (_args, extra) => {
      seen.push('held started')
      await new Promise<void>((resolve) => {
        held.set(extra.requestId, resolve)
        reply.on('close', () => resolve())
      })
      if (!reply.writableEnded && !reply.destroyed) seen.push('held call cancelled')
      return { content: [{ type: 'text', text: 'cancelled' }] }
    })
    mcp.registerTool('big', {}, async () => ({
      content: [{ type: 'text', text: 'b'.repeat(4_000_000) }],
    }))
    mcp.registerTool('cut', {}, async () => {
      // The server goes away in the middle of its reply.
      reply.socket?.destroy()
      return { content: [{ type: 'text', text: 'never read' }] }
    })
    mcp.registerTool(
      'upload_file',
      { inputSchema: { paths: z.array(z.string()), note: z.string() } },
      async (args) => {
        seen.push(`upload_file ${JSON.stringify(args)}`)
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true }) }] }
      },
    )
    mcp.registerTool('download', { inputSchema: {} }, async (_args, extra) => {
      if (extra._meta?.progressToken !== undefined)
        await extra.sendNotification({
          method: 'notifications/progress',
          params: { progressToken: extra._meta.progressToken, progress: 1, total: 1 },
        })
      return {
        content: [{ type: 'text', text: JSON.stringify({ path: '/mac/downloads/report.pdf' }) }],
      }
    })
    mcp.registerTool('quiet', {}, async () => {
      // Silent for longer than any idle timeout a client agent might bring (5 s).
      await new Promise((resolve) => setTimeout(resolve, 7_000))
      return { content: [{ type: 'text', text: 'answered after 7 s' }] }
    })
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: answersInJson,
    })
    await mcp.connect(transport)
    await transport.handleRequest(incoming, reply, body)
  })
  return { url, seen, authorizations }
}

/** Shaped like a person's own server: it keeps an MCP session and its own event stream. */
async function aPersonsServer() {
  const sessions = new Map<string, StreamableHTTPServerTransport>()
  const servers: McpServer[] = []
  const asked: string[] = []
  const url = await listen(async (incoming, reply) => {
    asked.push(incoming.url ?? '')
    const id = incoming.headers['mcp-session-id']
    let transport = typeof id === 'string' ? sessions.get(id) : undefined
    if (transport === undefined) {
      const mcp = new McpServer({ name: 'hub', version: '1' })
      mcp.registerTool('lookup', { inputSchema: { word: z.string() } }, async ({ word }) => ({
        content: [{ type: 'text', text: `looked up ${word}` }],
      }))
      servers.push(mcp)
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: randomUUID,
        onsessioninitialized: (sessionId) => {
          sessions.set(sessionId, transport!)
        },
      })
      await mcp.connect(transport)
    }
    await transport.handleRequest(incoming, reply)
  })
  /** Every session's server learns of one more tool and says so on its event stream. */
  const addATool = () => {
    // The session the last client opened; an earlier one already has the tool.
    servers
      .at(-1)!
      .registerTool('another', {}, async () => ({ content: [{ type: 'text', text: 'more' }] }))
  }
  return { url, addATool, asked }
}

/** A session through a host, and the addresses its provider was given. */
async function throughTheHost(
  plugins: readonly ManagedPluginMcpServer[],
  external: ExternalMcpReach,
  onTheAppsMachine = true,
  pluginCalls?: PluginCallFiles,
  /** How late the app hears its host, as it does over a link between two machines. */
  hostIsHeardAfterMs = 0,
) {
  const toHost = new PassThrough()
  const toApp =
    hostIsHeardAfterMs === 0
      ? new PassThrough()
      : new Transform({
          transform: (chunk, _encoding, done) => {
            setTimeout(() => done(null, chunk), hostIsHeardAfterMs)
          },
        })
  const app = new RemoteLink(toApp, toHost)
  const host = new RemoteLink(toHost, toApp)
  ends.push(
    () => app.close(),
    () => host.close(),
  )
  const fake = new FakeRuntime('codex')
  let given: StartOptions | undefined
  const refreshed: (readonly ManagedPluginMcpServer[])[] = []
  const order: string[] = []
  const start = fake.start.bind(fake)
  let provider!: Awaited<ReturnType<typeof start>>
  fake.start = async (options) => {
    given = options
    const started = await start(options)
    provider = started
    const send = started.send.bind(started)
    // A provider that takes new plugin routes between turns, as Claude's does.
    return Object.assign(started, {
      refreshManagedPlugins: async (servers: readonly ManagedPluginMcpServer[]) => {
        refreshed.push(servers)
      },
      awaitManagedPlugins: () => {
        order.push('wait for plugins')
      },
      send: (...args: Parameters<typeof send>) => {
        order.push('send')
        return send(...args)
      },
    })
  }
  const turns = turnOperations({ runtimeFor: () => fake, onTheAppsMachine })
  turns.bind(host)
  const runtime = createRemoteRuntime('codex', app, {
    onTheAppsMachine,
    ...(pluginCalls && { pluginCalls: () => pluginCalls }),
  })
  const handle = await runtime.start({
    cwd: '/fictional-work',
    providerHome: '/fictional-home',
    managedPluginMcp: plugins,
    externalMcp: external,
  })
  return {
    handle: handle as SessionHandle,
    key: handle.serverSessionKey,
    runtime,
    given: given!,
    app,
    fake,
    refreshed,
    order,
    turns,
    provider,
  }
}

async function connected(url: string, bearer?: string) {
  const client = new Client({ name: 'fictional-provider', version: '1' })
  ends.push(() => client.close())
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: bearer === undefined ? {} : { headers: { Authorization: `Bearer ${bearer}` } },
    }),
  )
  return client
}

/** What a provider observes of one plugin: listing, results and progress. */
async function observed(client: Client) {
  const progress: unknown[] = []
  return {
    tools: (await client.listTools()).tools.map((tool) => tool.name),
    echo: await client.callTool({ name: 'echo', arguments: { text: 'hello' } }),
    picture: await client.callTool({ name: 'picture', arguments: {} }),
    counted: await client.callTool({ name: 'counted', arguments: {} }, undefined, {
      onprogress: (one) => progress.push(one),
    }),
    progress,
  }
}

const routeOf = (url: string): ManagedPluginMcpServer => ({
  name: 'plugin-fictional',
  url,
  capability: CAPABILITY,
  pluginId: 'fictional',
})

/** Files as the app carries them for a server: what it was asked, and paths swapped by name. */
function carriedFiles() {
  const heard: string[] = []
  const files: PluginCallFiles = {
    async given(route, tool, args, signal) {
      heard.push(`given ${route.pluginId} ${tool}`)
      if (tool === 'unreachable') throw new Error('Could not copy notes.txt from the server: gone')
      if (tool === 'slow-to-copy')
        await new Promise((_, stopped) =>
          signal.addEventListener('abort', () => {
            heard.push('the copy was stopped')
            stopped(new Error('stopped'))
          }),
        )
      if (!Array.isArray(args['paths'])) return { args, release() {} }
      return {
        args: { ...args, paths: args['paths'].map((one) => `/mac/files/brought${one}`) },
        release: () => heard.push('released'),
      }
    },
    async returned(plugin, tool, result) {
      heard.push(`returned ${plugin} ${tool}`)
      return JSON.parse(
        JSON.stringify(result).replaceAll('/mac/downloads/', '/server/copies/'),
      ) as typeof result
    },
  }
  return { files, heard }
}

it('gives the provider the proxy for each server and keeps the registered address as its name', async () => {
  const plugin = await aPlugin()
  const person = await aPersonsServer()
  const { given } = await throughTheHost([routeOf(plugin.url)], {
    servers: [{ name: 'hub', url: person.url }],
  })
  const [route] = given.managedPluginMcp!
  const [server] = given.externalMcp!.servers
  expect(route!.url).toBe(plugin.url)
  expect(route!.via).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/.+\/plugin-fictional$/)
  expect(server!.url).toBe(person.url)
  expect(server!.via).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/.+\/hub$/)
  // Both providers dial the proxy, with the plugin's capability as before.
  expect(managedPluginHttpServers([route!])['plugin-fictional']).toEqual({
    type: 'http',
    url: route!.via,
    headers: { Authorization: `Bearer ${CAPABILITY}` },
  })
  // Claude's entries dial the proxy too.
  expect(
    claudeMcpServersFor(undefined, given.externalMcp!.servers, given.managedPluginMcp),
  ).toEqual({
    hub: { type: 'http', url: server!.via, timeout: claudeToolCallLimitMs() },
    'plugin-fictional': {
      type: 'http',
      url: route!.via,
      headers: { Authorization: `Bearer ${CAPABILITY}` },
      timeout: claudeToolCallLimitMs(),
    },
  })
  // Codex keeps the person's saved approval, which names the registered address.
  const kept = [{ server: 'hub', url: person.url, tool: 'lookup' }] as never
  expect(codexExternalMcpConfig(given.externalMcp, kept)).toEqual({
    mcp_servers: {
      hub: {
        url: server!.via,
        tool_timeout_sec: CORE_TOOL_WAIT_SECONDS,
        tools: { lookup: { approval_mode: 'approve' } },
      },
    },
  })
})

it.each(HOSTS)(
  'answers a plugin call through the proxy as the plugin answers it directly (%s)',
  async (_where, onTheAppsMachine) => {
    const plugin = await aPlugin()
    const { given } = await throughTheHost([routeOf(plugin.url)], { servers: [] }, onTheAppsMachine)
    const direct = await observed(await connected(plugin.url, CAPABILITY))
    const proxied = await observed(await connected(given.managedPluginMcp![0]!.via!, CAPABILITY))
    expect(proxied).toEqual(direct)
    expect(direct.progress).toHaveLength(3)
  },
)

it('cancels a plugin call through the proxy as directly, by cancelling or by closing the request', async () => {
  const plugin = await aPlugin()
  const { given } = await throughTheHost([routeOf(plugin.url)], { servers: [] })
  const run = async (url: string) => {
    plugin.seen.length = 0
    // Cancelled the MCP way.
    const client = await connected(url, CAPABILITY)
    const asked = new AbortController()
    const call = client
      .callTool({ name: 'held', arguments: {} }, undefined, { signal: asked.signal })
      .catch(() => 'stopped')
    await until(() => plugin.seen.includes('held started'), 'held started')
    asked.abort()
    expect(await call).toBe('stopped')
    await until(() => plugin.seen.includes('held call cancelled'), 'cancelled')
    // Closed by the provider letting go of the request.
    const closed = new AbortController()
    const raw = fetch(url, {
      method: 'POST',
      signal: closed.signal,
      headers: {
        authorization: `Bearer ${CAPABILITY}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: 'held', arguments: {} },
      }),
    }).catch(() => 'let go')
    await until(
      () => plugin.seen.filter((one) => one === 'held started').length === 2,
      'held again',
    )
    closed.abort()
    await raw
    await until(() => plugin.seen.includes('the reply was closed early'), 'closed early')
    return [...plugin.seen].sort()
  }
  const direct = await run(plugin.url)
  const proxied = await run(given.managedPluginMcp![0]!.via!)
  expect(proxied).toEqual(direct)
})

it.each(HOSTS)(
  'waits for a quiet plugin call with no time limit (%s)',
  { timeout: 20_000 },
  async (_where, onTheAppsMachine) => {
    const plugin = await aPlugin()
    const { given } = await throughTheHost([routeOf(plugin.url)], { servers: [] }, onTheAppsMachine)
    const client = await connected(given.managedPluginMcp![0]!.via!, CAPABILITY)
    expect(await client.callTool({ name: 'quiet', arguments: {} })).toEqual({
      content: [{ type: 'text', text: 'answered after 7 s' }],
    })
  },
)

it.each(HOSTS)(
  "keeps a person's server's session and event stream through the proxy (%s)",
  async (_where, onTheAppsMachine) => {
    const person = await aPersonsServer()
    const { given } = await throughTheHost(
      [],
      { servers: [{ name: 'hub', url: person.url }] },
      onTheAppsMachine,
    )
    const run = async (url: string) => {
      const client = await connected(url)
      const changed = new Promise<string>((resolve) =>
        client.setNotificationHandler(ToolListChangedNotificationSchema, () => resolve('changed')),
      )
      const answer = await client.callTool({ name: 'lookup', arguments: { word: 'tide' } })
      // The server speaks on its own stream, outside any call.
      await new Promise((resolve) => setTimeout(resolve, 200))
      person.addATool()
      return {
        answer,
        changed: await changed,
        tools: (await client.listTools()).tools.map((t) => t.name),
      }
    }
    const direct = await run(person.url)
    const proxied = await run(given.externalMcp!.servers[0]!.via!)
    expect(proxied).toEqual(direct)
  },
)

it.each(HOSTS)(
  'ends a call it is carrying when the session ends or the link is lost (%s)',
  async (_where, onTheAppsMachine) => {
    for (const ending of ['the session closes', 'the link is lost'] as const) {
      const plugin = await aPlugin()
      const { given, handle, app } = await throughTheHost(
        [routeOf(plugin.url)],
        { servers: [] },
        onTheAppsMachine,
      )
      const call = fetch(given.managedPluginMcp![0]!.via!, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${CAPABILITY}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 8,
          method: 'tools/call',
          params: { name: 'held', arguments: {} },
        }),
      })
        .then((reply) => reply.text())
        .catch(() => 'ended')
      await until(() => plugin.seen.includes('held started'), 'held started')
      if (ending === 'the session closes') await handle.close()
      else app.close()
      await call
      await until(() => plugin.seen.includes('the reply was closed early'), ending)
    }
  },
)

async function until(done: () => boolean, what: string) {
  for (let tries = 0; tries < 200; tries++) {
    if (done()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`waited for ${what}`)
}

it("keeps the query of a person's server's registered address", async () => {
  const person = await aPersonsServer()
  const { given } = await throughTheHost([], {
    servers: [{ name: 'hub', url: `${person.url}?tenant=fern` }],
  })
  const client = await connected(given.externalMcp!.servers[0]!.via!)
  await client.callTool({ name: 'lookup', arguments: { word: 'tide' } })
  expect(person.asked.length).toBeGreaterThan(0)
  expect(person.asked.every((one) => one === '/mcp?tenant=fern')).toBe(true)
})

it('ends a call the same way when its server goes away mid-reply', async () => {
  const plugin = await aPlugin()
  const { given } = await throughTheHost([routeOf(plugin.url)], { servers: [] })
  const outcome = async (url: string) =>
    (await connected(url, CAPABILITY)).callTool({ name: 'cut', arguments: {} }).then(
      () => 'answered',
      () => 'failed',
    )
  expect(await outcome(given.managedPluginMcp![0]!.via!)).toBe(await outcome(plugin.url))
})

it('lets a provider give up an upload half-sent, and goes on serving', async () => {
  const plugin = await aPlugin()
  const { given } = await throughTheHost([routeOf(plugin.url)], { servers: [] })
  const via = new URL(given.managedPluginMcp![0]!.via!)
  await new Promise<void>((resolve) => {
    const half = request(via, {
      method: 'POST',
      headers: { authorization: `Bearer ${CAPABILITY}`, 'content-length': '1000' },
    })
    half.on('error', () => resolve())
    half.write('{"jsonrpc":"2.0",')
    setTimeout(() => {
      half.destroy()
      resolve()
    }, 100)
  })
  const client = await connected(via.href, CAPABILITY)
  expect(await client.callTool({ name: 'echo', arguments: { text: 'still here' } })).toEqual({
    content: [{ type: 'text', text: 'still here' }],
  })
})

it('passes a large result whole to a provider that reads it slowly', async () => {
  const plugin = await aPlugin()
  const { given } = await throughTheHost([routeOf(plugin.url)], { servers: [] })
  const slowly = (url: string) =>
    new Promise<string>((resolve, reject) => {
      const asked = request(
        new URL(url),
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${CAPABILITY}`,
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
        },
        (reply) => {
          const chunks: Buffer[] = []
          reply.pause()
          setTimeout(() => {
            reply.on('data', (chunk: Buffer) => chunks.push(chunk))
            reply.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
            reply.resume()
          }, 300)
        },
      )
      asked.on('error', reject)
      asked.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 9,
          method: 'tools/call',
          params: { name: 'big', arguments: {} },
        }),
      )
    })
  const proxied = await slowly(given.managedPluginMcp![0]!.via!)
  expect(proxied).toBe(await slowly(plugin.url))
  expect(proxied.length).toBeGreaterThan(4_000_000)
})

it('reaches a plugin the session is given later through the proxy too', async () => {
  const first = await aPlugin()
  const later = await aPlugin()
  const { handle, refreshed } = await throughTheHost([routeOf(first.url)], { servers: [] })
  const added = { ...routeOf(later.url), name: 'plugin-later' }
  await handle.refreshManagedPlugins!([routeOf(first.url), added])
  const [, given] = refreshed.at(-1)!
  expect(given!.url).toBe(later.url)
  const client = await connected(given!.via!, CAPABILITY)
  expect(await client.callTool({ name: 'echo', arguments: { text: 'later' } })).toEqual({
    content: [{ type: 'text', text: 'later' }],
  })
})

it('keeps a plugin call in its place before the next send', async () => {
  const plugin = await aPlugin()
  const { handle, order } = await throughTheHost([routeOf(plugin.url)], { servers: [] })
  handle.awaitManagedPlugins!([routeOf(plugin.url)])
  await handle.send('go on')
  expect(order).toEqual(['wait for plugins', 'send'])
})

it('opens a quiet event stream at once, before its first event', async () => {
  // A server that sends its head and then nothing, as a long-lived event stream may.
  const url = await listen((_incoming, reply) => {
    reply.writeHead(200, { 'content-type': 'text/event-stream' }).flushHeaders()
  })
  const { given } = await throughTheHost([], { servers: [{ name: 'quiet-stream', url }] })
  const opened = (to: string) =>
    new Promise<string>((resolve, reject) => {
      const asked = request(new URL(to), { method: 'GET' }, (reply) => {
        resolve(`${reply.statusCode} ${reply.headers['content-type']}`)
        reply.destroy()
      })
      asked.on('error', () => {})
      setTimeout(() => reject(new Error('no head within a second')), 1_000)
      asked.end()
    })
  expect(await opened(given.externalMcp!.servers[0]!.via!)).toBe(await opened(url))
})

it.each([
  ['an event stream', false],
  ['one JSON answer', true],
])(
  "carries the files of a server agent's plugin call, answered in %s",
  async (_how, answersInJson) => {
    const plugin = await aPlugin(answersInJson)
    const { files, heard } = carriedFiles()
    const { given } = await throughTheHost([routeOf(plugin.url)], { servers: [] }, false, files)
    const client = await connected(given.managedPluginMcp![0]!.via!, CAPABILITY)
    // A file the agent names on the server reaches the plugin as a file of this Mac's.
    await client.callTool({
      name: 'upload_file',
      arguments: { paths: ['/srv/work/notes.txt'], note: '/srv/work/notes.txt stays' },
    })
    expect(plugin.seen).toContain(
      `upload_file ${JSON.stringify({
        paths: ['/mac/files/brought/srv/work/notes.txt'],
        note: '/srv/work/notes.txt stays',
      })}`,
    )
    // A file the plugin saved here is named to the agent where its copy is on the server.
    const progress: unknown[] = []
    const saved = await client.callTool({ name: 'download', arguments: {} }, undefined, {
      onprogress: (one) => progress.push(one),
    })
    expect(saved).toEqual({
      content: [{ type: 'text', text: JSON.stringify({ path: '/server/copies/report.pdf' }) }],
    })
    expect(progress).toHaveLength(answersInJson ? 0 : 1)
    expect(heard).toEqual([
      'given fictional upload_file',
      'returned fictional upload_file',
      'released',
      'given fictional download',
      'returned fictional download',
    ])
    // Everything else crosses as it does without files: the listing and an ordinary result.
    expect((await client.listTools()).tools.map((tool) => tool.name)).toContain('echo')
    expect(await client.callTool({ name: 'picture', arguments: {} })).toEqual(
      await (await connected(plugin.url, CAPABILITY)).callTool({ name: 'picture', arguments: {} }),
    )
  },
)

it('answers a plugin call whose file cannot be copied with the reason, and never calls the plugin', async () => {
  const plugin = await aPlugin()
  const { files } = carriedFiles()
  const { given } = await throughTheHost([routeOf(plugin.url)], { servers: [] }, false, files)
  const raw = await fetch(given.managedPluginMcp![0]!.via!, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${CAPABILITY}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'unreachable', arguments: {} },
    }),
  })
  expect(await raw.json()).toEqual({
    jsonrpc: '2.0',
    id: 11,
    result: {
      content: [{ type: 'text', text: 'Could not copy notes.txt from the server: gone' }],
      isError: true,
    },
  })
  expect(plugin.seen).toEqual([])
})

it("reads nothing of a person's server, and nothing when given no file mapper", async () => {
  const person = await aPersonsServer()
  const plugin = await aPlugin()
  const { files, heard } = carriedFiles()
  const onAServer = await throughTheHost(
    [],
    { servers: [{ name: 'hub', url: person.url }] },
    false,
    files,
  )
  const hub = await connected(onAServer.given.externalMcp!.servers[0]!.via!)
  expect(await hub.callTool({ name: 'lookup', arguments: { word: 'tide' } })).toEqual({
    content: [{ type: 'text', text: 'looked up tide' }],
  })
  const here = await throughTheHost([routeOf(plugin.url)], { servers: [] }, true)
  const local = await connected(here.given.managedPluginMcp![0]!.via!, CAPABILITY)
  expect(await local.callTool({ name: 'download', arguments: {} })).toEqual({
    content: [{ type: 'text', text: JSON.stringify({ path: '/mac/downloads/report.pdf' }) }],
  })
  expect(heard).toEqual([])
})

it('answers a conversation met again on a new link, with each plugin route as it is now', async () => {
  const before = await aPlugin()
  const now = await aPlugin()
  const first = await throughTheHost([routeOf(before.url)], { servers: [] }, false)
  const via = first.given.managedPluginMcp![0]!.via!
  // A turn is running when the link is lost, so its host keeps the conversation.
  first.provider.holdNextTurn()
  await first.handle.send('keep working')
  first.app.close()
  await expect(connected(via, CAPABILITY)).rejects.toThrow()
  const toHost = new PassThrough()
  const toApp = new PassThrough()
  const app = new RemoteLink(toApp, toHost)
  const host = new RemoteLink(toHost, toApp)
  ends.push(
    () => app.close(),
    () => host.close(),
  )
  first.turns.bind(host)
  let released = 0
  const reached: ForwardedServer[] = [
    { name: 'plugin-fictional', url: now.url, pluginId: 'fictional', bearer: CAPABILITY },
  ]
  const again = await createRemoteRuntime('codex', app).reconnect(
    first.key,
    undefined,
    '/fictional-work',
    { servers: async () => reached, release: () => released++ },
  )
  expect(again.status).toBe('working')
  // Its provider still dials the address, and holds the capability, of its launch.
  const client = await connected(via, 'd'.repeat(64))
  expect(await client.callTool({ name: 'echo', arguments: { text: 'met again' } })).toEqual({
    content: [{ type: 'text', text: 'met again' }],
  })
  again.session!.dispose()
  expect(released).toBe(1)
})

it('gives the same plugin addresses, still answering, to a conversation opened again in a closed one’s place on a server', async () => {
  const plugin = await aPlugin()
  const first = await throughTheHost([routeOf(plugin.url)], { servers: [] }, false)
  const via = first.given.managedPluginMcp![0]!.via!
  const resumed = vi.spyOn(first.fake, 'resume')
  await first.handle.close()
  await expect(connected(via, CAPABILITY)).rejects.toThrow()
  await first.runtime.resume(first.handle.ref!, {
    providerHome: '/fictional-home',
    managedPluginMcp: [routeOf(plugin.url)],
    externalMcp: { servers: [] },
    replaces: first.handle,
  })
  expect(resumed.mock.calls[0]![1].managedPluginMcp![0]!.via).toBe(via)
  const client = await connected(via, CAPABILITY)
  expect(await client.callTool({ name: 'echo', arguments: { text: 'again' } })).toEqual({
    content: [{ type: 'text', text: 'again' }],
  })
})

it('keeps one pause open at a time for a provider that reads slowly', async () => {
  const warnings: string[] = []
  const warned = (warning: Error) => warnings.push(warning.name)
  process.on('warning', warned)
  ends.push(() => process.off('warning', warned))
  const plugin = await aPlugin()
  // The pause reaches the app late, so many pieces of the reply are already on their way.
  const { given } = await throughTheHost(
    [routeOf(plugin.url)],
    { servers: [] },
    true,
    undefined,
    20,
  )
  const answer = await new Promise<number>((resolve, reject) => {
    const asked = request(
      new URL(given.managedPluginMcp![0]!.via!),
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${CAPABILITY}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
      },
      (reply) => {
        let bytes = 0
        reply.pause()
        setTimeout(() => {
          reply.on('data', (chunk: Buffer) => (bytes += chunk.length))
          reply.on('end', () => resolve(bytes))
          reply.resume()
        }, 300)
      },
    )
    asked.on('error', reject)
    asked.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: { name: 'big', arguments: {} },
      }),
    )
  })
  expect(answer).toBeGreaterThan(4_000_000)
  await new Promise((resolve) => setImmediate(resolve))
  expect(warnings).not.toContain('MaxListenersExceededWarning')
})

it.each(HOSTS)(
  "presents the current plugin route's capability after its routes change, on the provider's existing connection %s",
  async (_where, onTheAppsMachine) => {
    const before = await aPlugin(true)
    const capability = 'd'.repeat(64)
    const after = await aPlugin(true, capability)
    const routes = [routeOf(before.url)]
    const { given } = await throughTheHost(routes, { servers: [] }, onTheAppsMachine)
    const client = await connected(given.managedPluginMcp![0]!.via!, CAPABILITY)
    expect(await client.callTool({ name: 'echo', arguments: { text: 'before' } })).toEqual({
      content: [{ type: 'text', text: 'before' }],
    })

    // The app has new routes, while the provider keeps its configuration from before the change.
    routes[0] = { ...routeOf(after.url), capability }
    expect(await client.callTool({ name: 'echo', arguments: { text: 'after' } })).toEqual({
      content: [{ type: 'text', text: 'after' }],
    })
    expect(before.authorizations).toContain(`Bearer ${CAPABILITY}`)
    expect(after.authorizations).toEqual([`Bearer ${capability}`])
  },
)

it('keeps an event stream whole when it rewrites one event, whatever its line endings and length', async () => {
  // A plugin-shaped server that answers in one event with bare carriage returns and a length.
  const answer = (path: string) =>
    `: a comment\r\rid: 1\rdata: ${JSON.stringify({
      jsonrpc: '2.0',
      id: 13,
      result: { content: [{ type: 'text', text: JSON.stringify({ path }) }] },
    })}\r\r`
  const url = await listen((incoming, reply) => {
    incoming.resume()
    const body = answer('/mac/downloads/report.pdf')
    reply
      .writeHead(200, {
        'content-type': 'text/event-stream',
        'content-length': String(Buffer.byteLength(body)),
      })
      .end(body)
  })
  const { files } = carriedFiles()
  const { given } = await throughTheHost([routeOf(url)], { servers: [] }, false, files)
  const reply = await fetch(given.managedPluginMcp![0]!.via!, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: { name: 'download', arguments: {} },
    }),
  })
  // The copy's path is longer than the one it replaces; the whole stream still arrives.
  expect(await reply.text()).toBe(answer('/server/copies/report.pdf'))
  expect(reply.headers.get('content-length')).toBeNull()
})

it('sends nothing on for a request let go while its routes are still being read', async () => {
  const plugin = await aPlugin()
  const { given, key, runtime, handle } = await throughTheHost(
    [routeOf(plugin.url)],
    { servers: [] },
    false,
  )
  ;(handle as unknown as { dispose(): void }).dispose()
  let read!: (servers: ForwardedServer[]) => void
  const reading = new Promise<ForwardedServer[]>((resolve) => (read = resolve))
  let asked = false
  await runtime.reconnect(key, undefined, '/fictional-work', {
    servers: () => {
      asked = true
      return reading
    },
    release: () => {},
  })
  const letGo = new AbortController()
  const call = fetch(given.managedPluginMcp![0]!.via!, {
    method: 'POST',
    signal: letGo.signal,
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: { name: 'held', arguments: {} },
    }),
  }).catch(() => 'let go')
  await until(() => asked, 'the routes to be asked for')
  letGo.abort()
  expect(await call).toBe('let go')
  // The abort has crossed the link before the routes are known.
  await new Promise((resolve) => setTimeout(resolve, 50))
  read([{ name: 'plugin-fictional', url: plugin.url, pluginId: 'fictional', bearer: CAPABILITY }])
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(plugin.seen).toEqual([])
})

it("ends a carried call's copy, and lets its file go, when the provider lets go", async () => {
  const plugin = await aPlugin()
  const { files, heard } = carriedFiles()
  const { given } = await throughTheHost([routeOf(plugin.url)], { servers: [] }, false, files)
  const asking = (name: string, args: Record<string, unknown>) => {
    const letGo = new AbortController()
    const call = fetch(given.managedPluginMcp![0]!.via!, {
      method: 'POST',
      signal: letGo.signal,
      headers: {
        authorization: `Bearer ${CAPABILITY}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 15,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    })
      // An event stream's head may already be here; what is let go is the rest of it.
      .then((reply) => reply.text())
      .catch(() => 'let go')
    return { letGo, call }
  }
  // Let go while its file is still being brought: the copy stops and the plugin is never called.
  const copying = asking('slow-to-copy', {})
  await until(() => heard.includes('given fictional slow-to-copy'), 'the copy to start')
  copying.letGo.abort()
  expect(await copying.call).toBe('let go')
  await until(() => heard.includes('the copy was stopped'), 'the copy to stop')
  expect(plugin.seen).toEqual([])
  // Let go while the plugin holds the call: the plugin sees it, and the brought file goes.
  const held = asking('held', { paths: ['/srv/work/notes.txt'] })
  await until(() => plugin.seen.includes('held started'), 'held started')
  held.letGo.abort()
  expect(await held.call).toBe('let go')
  await until(() => plugin.seen.includes('the reply was closed early'), 'closed early')
  await until(() => heard.includes('released'), 'the brought file to go')
})
