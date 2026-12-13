import { claudeToolCallLimitMs } from '../src/claude/agent-tools'
import { PassThrough } from 'node:stream'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk'
import { RemoteLink } from '@brobot2/shared/remote-link'
import type { AgentToolset } from '../src/index'
import type { ManagedPluginMcpServer } from '../src/managed-plugin-mcp'
import { createRemoteRuntime } from '../src/remote/runtime'
import { turnOperations } from '../src/remote/server'
import { recordingClaudeRuntime } from './fake-claude-query'
import { startLocalMcpServer } from './helpers/local-mcp-server'

/**
 * A Claude agent on a server is given its tools as a Codex agent there is. BroCrew's own are at an
 * address of its host. Each plugin, and each server the person added, is at the address of its
 * host's proxy, which reaches it on the app's machine over the link.
 */

const ends: (() => unknown)[] = []
afterEach(async () => {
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
      beyondItsRails: 'nothing-its-rails-do-not-cover',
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
  const plugin = await startLocalMcpServer(['screenshot'])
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

it("gives the server's Claude a plugin it is given between turns at its host's proxy too", async () => {
  const { claude, runtime, given, route } = await aClaudeBehindAHost()
  const later = await startLocalMcpServer(['later'])
  ends.push(() => void later.close())
  const set: Record<string, McpServerConfig>[] = []
  // Claude's program takes new servers while it runs; the stand-in records what it is handed.
  Object.assign(claude.fq, {
    setMcpServers: async (servers: Record<string, McpServerConfig>) => {
      set.push(servers)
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

it.each([
  ['a server', false],
  ["the app's machine", true],
] as const)(
  'answers a tool the Claude behind %s still holds, at the route of now with its capability, after it refuses new routes',
  async (_where, onTheAppsMachine) => {
    const { claude, runtime, given, route } = await aClaudeBehindAHost(onTheAppsMachine)
    const capability = 'd'.repeat(64)
    const replacement = await startLocalMcpServer(['screenshot'], capability)
    ends.push(() => void replacement.close())
    // Claude's program refuses the new servers, and keeps the ones it has.
    Object.assign(claude.fq, {
      setMcpServers: async () => {
        throw new Error('fictional refusal')
      },
    })
    const handle = await runtime.start({ cwd: '/fictional-work', ...given })
    ends.push(() => handle.close())
    const held = claude.options()!.mcpServers!['plugin-fictional']
    await expect(
      handle.refreshManagedPlugins!([
        { ...route('plugin-fictional', replacement.url), capability },
      ]),
    ).rejects.toThrow('Plugin unavailable')
    // Its program still dials the address of its launch, with the capability of its launch. The
    // app's end follows the routes of now, and presents the replacement's own capability there.
    const client = await connectedAt(held)
    expect(await client.callTool({ name: 'screenshot' })).toMatchObject({
      content: [{ type: 'text' }],
    })
    expect(new Set(replacement.authorizations)).toEqual(new Set([`Bearer ${capability}`]))
  },
)
