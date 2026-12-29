import { claudeToolCallLimitMs } from '../src/claude/agent-tools'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk'
import { RemoteLink } from '@brobot2/shared/remote-link'
import type { AgentToolset, RuntimeEvent } from '../src/index'
import type { ManagedPluginMcpServer } from '../src/managed-plugin-mcp'
import { createRemoteRuntime } from '../src/remote/runtime'
import { turnOperations } from '../src/remote/server'
import {
  PLUGIN_ATTACHMENT_WAIT_MS,
  withManagedPluginAttachments,
} from '../src/managed-plugin-session'
import { guardDecides, recordingClaudeRuntime, toolOpts } from './fake-claude-query'
import { startLocalMcpServer } from './helpers/local-mcp-server'

/**
 * A Claude agent on a server is given its tools as a Codex agent there is. BroCrew's own are at an
 * address of its host. Each plugin, and each server the person added, is at the address of its
 * host's proxy, which reaches it on the app's machine over the link.
 */

const ends: (() => unknown)[] = []
afterEach(async () => {
  vi.useRealTimers()
  for (const end of ends.splice(0).reverse()) await end()
})

const CAPABILITY = 'c'.repeat(64)
const OWN: AgentToolset = {
  server: 'brobot',
  tools: [
    {
      name: 'read',
      description: 'Read the work.',
      input: { from: z.string() },
      call: async () => ({ text: 'read' }),
    },
  ],
}

/** The real Claude runtime behind a host, a server's unless told, and the app's end of its link. */
async function aClaudeBehindAHost(onTheAppsMachine = false) {
  const toHost = new PassThrough()
  const toApp = new PassThrough()
  const app = new RemoteLink(toApp, toHost)
  const host = new RemoteLink(toHost, toApp)
  const claude = recordingClaudeRuntime()
  turnOperations({ runtimeFor: () => claude.runtime, onTheAppsMachine }).bind(host)
  const plugin = await startLocalMcpServer(
    ['screenshot'],
    undefined,
    undefined,
    'original screenshot',
  )
  const hub = await startLocalMcpServer(['lookup'])
  // The servers are left to end by themselves: a connection kept open to one would hold its close.
  ends.push(
    () => void plugin.close(),
    () => void hub.close(),
    () => app.close(),
    () => host.close(),
  )
  const route = (name: string, url = plugin.url): ManagedPluginMcpServer => ({
    name,
    url,
    capability: CAPABILITY,
    pluginId: 'fictional',
  })
  return {
    claude,
    route,
    runtime: createRemoteRuntime('claude', app, { onTheAppsMachine }),
    given: {
      providerHome: '/fictional-home',
      agentTools: OWN,
      managedPluginMcp: [route('plugin-fictional')],
      externalMcp: { servers: [{ name: 'hub', url: hub.url }] },
    },
  }
}

/** A connection to an address Claude was given, made as Claude's program makes it. */
async function connectedAt(entry: McpServerConfig | undefined) {
  if (entry?.type !== 'http') throw new Error('Claude was given no http address.')
  const client = new Client({ name: 'fictional-claude', version: '1' })
  ends.push(() => client.close())
  await client.connect(
    new StreamableHTTPClientTransport(new URL(entry.url), {
      requestInit: { headers: entry.headers ?? {} },
    }),
  )
  return client
}

/** What answers at an address Claude was given. */
async function toolsAt(entry: McpServerConfig | undefined) {
  return (await (await connectedAt(entry)).listTools()).tools.map((tool) => tool.name)
}

it.each(['start', 'resume'] as const)(
  "gives the server's Claude each plugin and each of the person's servers at its host's proxy, on a %s",
  async (launch) => {
    const { claude, runtime, given } = await aClaudeBehindAHost()
    const handle =
      launch === 'start'
        ? await runtime.start({ cwd: '/fictional-work', ...given })
        : await runtime.resume(
            { provider: 'claude', sessionId: 'sess_55', cwd: '/fictional-work', rotation: 0 },
            given,
          )
    ends.push(() => handle.close())
    const servers = claude.options()!.mcpServers!
    const atTheProxy = (name: string) =>
      expect.stringMatching(
        new RegExp(`^http://127\\.0\\.0\\.1:\\d+/${handle.serverSessionKey}/${name}$`),
      )
    // The plugin keeps its name and its capability; only the address Claude dials is the proxy's.
    expect(servers['plugin-fictional']).toEqual({
      type: 'http',
      url: atTheProxy('plugin-fictional'),
      headers: { Authorization: `Bearer ${CAPABILITY}` },
      timeout: claudeToolCallLimitMs(),
    })
    expect(servers['hub']).toEqual({
      type: 'http',
      url: atTheProxy('hub'),
      timeout: claudeToolCallLimitMs(),
    })
    // BroCrew's own tools are at an address of the host itself, with no limit on a call.
    expect(servers['brobot']).toEqual({
      type: 'http',
      url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\//),
      timeout: claudeToolCallLimitMs(),
    })
    // And those addresses answer: each reaches its server on the app's machine over the link.
    expect(await toolsAt(servers['plugin-fictional'])).toEqual(['screenshot'])
    expect(await toolsAt(servers['hub'])).toEqual(['lookup'])
  },
)

it.each([false, true])(
  'a file handed to BroCrew is asked about where it lies, and the question reaches the app (app host: %s)',
  async (onTheAppsMachine) => {
    const folder = mkdtempSync(join(tmpdir(), 'handed-on-a-server-'))
    ends.push(() => rmSync(folder, { recursive: true, force: true }))
    const [free, other] = ['free.md', 'other.md'].map((name) => join(folder, name)) as [
      string,
      string,
    ]
    for (const file of [free, other]) writeFileSync(file, 'words')
    const { claude, runtime, given } = await aClaudeBehindAHost(onTheAppsMachine)
    Object.assign(claude.fq, { readFile: async (path: string) => (path === free ? {} : null) })
    const handle = await runtime.start({ cwd: folder, ...given, approvalMode: 'ask' })
    ends.push(() => handle.close())
    const cards: RuntimeEvent[] = []
    void (async () => {
      for await (const event of handle.events())
        if (event.type === 'permission_request') cards.push(event)
    })()
    const decides = (file: string) =>
      guardDecides(claude.options()!, 'mcp__brobot__read', { resources: [file] })
    expect(await decides(free)).toBe('allow')
    expect(await decides(other)).toBe('ask')
    const input = { resources: [free, other] }
    const { canUseTool } = claude.options()!
    const answer = canUseTool!('mcp__brobot__read', input, toolOpts('tu_1') as never)
    await vi.waitFor(() => expect(cards).toHaveLength(1))
    expect(cards[0]).toMatchObject({ asks: 'hand-over-files', scope: { paths: [other] } })
    await handle.respondPermission('tu_1', { outcome: 'deny' })
    expect(await answer).toMatchObject({ behavior: 'deny' })
  },
)

it("gives the server's Claude a plugin it is given between turns at its host's proxy too", async () => {
  const { claude, runtime, given, route } = await aClaudeBehindAHost()
  const later = await startLocalMcpServer(['later'])
  ends.push(() => void later.close())
  const set: Record<string, McpServerConfig>[] = []
  // Claude's program takes new servers while it runs; the stand-in records what it is handed.
  Object.assign(claude.fq, {
    setMcpServers: async (servers: Record<string, McpServerConfig>) => {
      set.push(servers)
      expect(await toolsAt(servers['plugin-later'])).toEqual(['later'])
      return {}
    },
  })
  const handle = await runtime.start({ cwd: '/fictional-work', ...given })
  ends.push(() => handle.close())
  await handle.refreshManagedPlugins!([route('plugin-fictional'), route('plugin-later', later.url)])
  const added = set.at(-1)!['plugin-later']
  expect(added).toMatchObject({
    type: 'http',
    url: expect.stringMatching(
      new RegExp(`^http://127\\.0\\.0\\.1:\\d+/${handle.serverSessionKey}/plugin-later$`),
    ),
  })
  expect(await toolsAt(added)).toEqual(['later'])
})

it.each(
  (
    [
      ['a server', false],
      ["the app's machine", true],
    ] as const
  ).flatMap(([where, onTheAppsMachine]) =>
    (['refused', 'connection-errors', 'reconnect'] as const).map((failure) => ({
      where,
      onTheAppsMachine,
      failure,
    })),
  ),
)(
  'keeps the next turn and its routes in agreement behind $where after $failure',
  async ({ onTheAppsMachine, failure }) => {
    const { claude, runtime, given, route } = await aClaudeBehindAHost(onTheAppsMachine)
    const capability = 'd'.repeat(64)
    const replacement = await startLocalMcpServer(
      ['lookup'],
      capability,
      undefined,
      'replacement lookup',
    )
    ends.push(() => void replacement.close())
    let accepted = false
    Object.assign(claude.fq, {
      setMcpServers: async () => {
        if (failure === 'refused') throw new Error('fictional refusal')
        accepted = true
        return {
          added: ['plugin-fictional'],
          removed: [],
          errors:
            failure === 'connection-errors'
              ? { 'plugin-fictional': 'fictional connection failure' }
              : {},
        }
      },
      reconnectMcpServer: async () => {
        throw new Error('fictional reconnect failure')
      },
    })
    const handle = await runtime.start({ cwd: '/fictional-work', ...given })
    ends.push(() => handle.close())
    // The program has already opened this connection and cached its advertised list.
    const client = await connectedAt(claude.options()!.mcpServers!['plugin-fictional'])
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(['screenshot'])
    expect(await client.callTool({ name: 'screenshot' })).toMatchObject({
      content: [{ type: 'text', text: 'original screenshot' }],
    })
    const refresh = handle.refreshManagedPlugins!(
      [{ ...route('plugin-fictional', replacement.url), capability }],
      failure === 'reconnect' ? ['plugin-fictional'] : [],
    )
    if (failure === 'refused') await expect(refresh).rejects.toThrow('Plugin unavailable')
    else await expect(refresh).resolves.toEqual({ failed: ['plugin-fictional'] })
    const heldTools = accepted ? ['lookup'] : ['screenshot']
    await handle.send('Use the tools from the list the program holds.')
    // Use the same open client on the next turn, not a new handshake after replacement.
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(heldTools)
    expect(await client.callTool({ name: heldTools[0]! })).toMatchObject({
      content: [{ type: 'text', text: accepted ? 'replacement lookup' : 'original screenshot' }],
    })
    expect(new Set(replacement.authorizations)).toEqual(
      new Set(accepted ? [`Bearer ${capability}`] : []),
    )
  },
)

it.each([false, true])(
  'keeps a turn unsent until a held refresh refuses, on the app machine %s',
  async (onTheAppsMachine) => {
    const { claude, runtime, given, route } = await aClaudeBehindAHost(onTheAppsMachine)
    const replacement = await startLocalMcpServer(
      ['lookup'],
      undefined,
      undefined,
      'replacement lookup',
    )
    ends.push(() => void replacement.close())
    let refuse!: (error: Error) => void
    const setMcpServers = vi.fn(
      () =>
        new Promise<never>((_resolve, reject) => {
          refuse = reject
        }),
    )
    Object.assign(claude.fq, { setMcpServers })
    let servers = given.managedPluginMcp
    const raw = await runtime.start({ cwd: '/fictional-work', ...given })
    const send = vi.spyOn(raw, 'send')
    vi.spyOn(runtime, 'start').mockResolvedValue(raw)
    const handle = await withManagedPluginAttachments(runtime, {
      read: async () => ({ revision: servers[0]!.url, servers }),
      close: async () => {},
    }).start({ cwd: '/fictional-work', ...given })
    ends.push(() => handle.close())
    const client = await connectedAt(claude.options()!.mcpServers!['plugin-fictional'])
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(['screenshot'])
    servers = [route('plugin-fictional', replacement.url)]
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const sending = handle.send('Use the cached screenshot tool after the refresh decision.')
    try {
      await vi.waitFor(() => expect(setMcpServers).toHaveBeenCalledOnce())
      await vi.advanceTimersByTimeAsync(PLUGIN_ATTACHMENT_WAIT_MS + 1)
      expect(send).not.toHaveBeenCalled()
      expect(handle.status()).toBe('working')
    } finally {
      refuse(new Error('fictional refusal after the wrapper budget'))
      await sending
      vi.useRealTimers()
    }
    expect(send).toHaveBeenCalledExactlyOnceWith(
      'Use the cached screenshot tool after the refresh decision.',
    )
    expect(await client.callTool({ name: 'screenshot' })).toMatchObject({
      content: [{ type: 'text', text: 'original screenshot' }],
    })
  },
)
