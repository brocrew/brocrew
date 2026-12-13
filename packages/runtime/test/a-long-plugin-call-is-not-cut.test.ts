import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { CodexRuntime } from '../src/codex'
import { createRemoteRuntime } from '../src/remote/runtime'
import { turnOperations } from '../src/remote/server'
import { recordingClaudeRuntime } from './fake-claude-query'
import { readinessHomes, route, Wire } from './fixtures/plugin-readiness'
import { startLocalMcpServer } from './helpers/local-mcp-server'

/**
 * A call to a plugin's tool, or to a tool of a server the person added, may take longer than a
 * minute. Each program gives a tool server's call 60 seconds unless that server's entry says
 * otherwise: Claude was measured cutting a 90-second call at 60.0 s (12 Dec 2026, Claude Code
 * 2.1.322), and Codex's own default is the same by its configuration reference, not measured here.
 * So each entry says how long, as the entry for BroCrew's own tools does. The client here stands
 * for the program's: it waits as long as the entry it was given says, and 60 seconds if it says
 * nothing.
 */

const { home } = readinessHomes()
// The shared homes come with stopped clocks; these calls cross real sockets.
beforeEach(() => vi.useRealTimers())
const ends: (() => unknown)[] = []
afterEach(async () => {
  vi.useRealTimers()
  for (const end of ends.splice(0).reverse()) await end()
})

const CAPABILITY = 'c'.repeat(64)

interface Entry {
  readonly url: string
  readonly headers?: Record<string, string>
  /** How long the entry tells its program to wait for a call, when it says. */
  readonly waitMs?: number
}

/** The entries a program is given for a plugin and for one of the person's servers. */
async function entriesFor(
  provider: 'claude' | 'codex',
  local: boolean,
  before: () => Promise<void>,
) {
  const toHost = new PassThrough()
  const toApp = new PassThrough()
  const app = new RemoteLink(toApp, toHost)
  const host = new RemoteLink(toHost, toApp)
  const plugin = await startLocalMcpServer(['screenshot'], CAPABILITY, before)
  const hub = await startLocalMcpServer(['lookup'], undefined, before)
  const given = {
    managedPluginMcp: [{ ...route, url: plugin.url, capability: CAPABILITY }],
    externalMcp: { servers: [{ name: 'hub', url: hub.url }] },
  }
  const closes = (handle: { close(): Promise<void> }) =>
    ends.push(
      () => void plugin.close(),
      () => void hub.close(),
      () => app.close(),
      () => host.close(),
      () => handle.close().catch(() => {}),
    )
  if (provider === 'claude') {
    const claude = recordingClaudeRuntime()
    turnOperations({ runtimeFor: () => claude.runtime, onTheAppsMachine: local }).bind(host)
    closes(
      await createRemoteRuntime('claude', app, { onTheAppsMachine: local }).start({
        cwd: '/fictional-work',
        providerHome: '/fictional-home',
        ...given,
      }),
    )
    const servers = claude.options()!.mcpServers!
    const entry = (name: string): Entry => {
      const one = servers[name]
      if (one?.type !== 'http') throw new Error(`Claude was given no http address for ${name}.`)
      return { url: one.url, headers: one.headers, waitMs: one.timeout }
    }
    return { plugin: entry(route.name), server: entry('hub') }
  }
  const location = home()
  const wire = new Wire(location)
  turnOperations({ runtimeFor: () => new CodexRuntime(() => wire), onTheAppsMachine: local }).bind(
    host,
  )
  closes(
    await createRemoteRuntime('codex', app, { onTheAppsMachine: local }).start({
      ...location,
      model: 'm',
      ...given,
    }),
  )
  const launched = wire.requests.find((one) => one.method === 'thread/start')!.params as {
    config: {
      mcp_servers: Record<
        string,
        { url: string; http_headers?: Record<string, string>; tool_timeout_sec?: number }
      >
    }
  }
  const entry = (name: string): Entry => {
    const one = launched.config.mcp_servers[name]!
    return {
      url: one.url,
      headers: one.http_headers,
      waitMs: one.tool_timeout_sec === undefined ? undefined : one.tool_timeout_sec * 1000,
    }
  }
  return { plugin: entry(route.name), server: entry('hub') }
}

const CASES = (['claude', 'codex'] as const).flatMap((provider) =>
  (
    [
      ["on the app's machine", true],
      ['on a server', false],
    ] as const
  ).flatMap(([where, local]) =>
    (
      [
        ["a plugin's tool", 'plugin', 'screenshot'],
        ["a tool of the person's own server", 'server', 'lookup'],
      ] as const
    ).map(([what, which, tool]) => [provider, what, where, local, which, tool] as const),
  ),
)

it.each(CASES)(
  '%s is answered by %s after 90 seconds %s',
  async (provider, _what, _where, local, which, tool) => {
    let started = false
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    ends.push(release)
    const entries = await entriesFor(provider, local, () => {
      started = true
      return held
    })
    const entry = entries[which]
    const client = new Client({ name: 'fictional-program', version: '1' })
    ends.push(() => client.close().catch(() => {}))
    await client.connect(
      new StreamableHTTPClientTransport(new URL(entry.url), {
        requestInit: { headers: entry.headers ?? {} },
      }),
    )
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let settled = false
    const answer = client.callTool(
      { name: tool, arguments: {} },
      undefined,
      // With no word from its entry the client gives the call its own 60 seconds.
      entry.waitMs === undefined ? undefined : { timeout: entry.waitMs },
    )
    void answer.then(
      () => (settled = true),
      () => (settled = true),
    )
    await vi.waitFor(() => expect(started).toBe(true))
    await vi.advanceTimersByTimeAsync(90_000)
    expect(settled).toBe(false)
    release()
    vi.useRealTimers()
    expect((await answer).content).toEqual([{ type: 'text', text: 'never called' }])
  },
)
