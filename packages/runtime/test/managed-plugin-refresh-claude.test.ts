import { claudeToolCallLimitMs } from '../src/claude/agent-tools'
import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { ClaudeRuntime, type ClaudeQuery } from '../src/claude/claude-runtime'
import { AsyncQueue } from '../src/internal/async-queue'
import type { SessionHandle } from '../src/runtime'
import {
  PLUGIN_ATTACHMENT_WAIT_MS,
  withManagedPluginAttachments,
  type ManagedPluginAttachmentSource,
} from '../src/managed-plugin-session'
const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.useRealTimers()
  for (const close of cleanup.splice(0)) await close()
})
it.each([false, true])(
  'Claude discovery follows refreshed routes only after a successful refresh (failed %s)',
  async (failed) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'fictional-discovery-refresh-')))
    const frames = new AsyncQueue<SDKMessage>()
    const initial = {
      name: 'plugin-fern',
      pluginId: 'fern',
      url: 'http://127.0.0.1:8123/mcp',
      capability: 'a'.repeat(64),
    }
    const added = { ...initial, name: 'plugin-willow', pluginId: 'willow' }
    const observations: Parameters<NonNullable<ManagedPluginAttachmentSource['observe']>>[0][] = []
    const query: ClaudeQuery = {
      interrupt: async () => {},
      close: () => frames.close(),
      return: async () => frames.close(),
      setMcpServers: async () => ({
        added: [],
        removed: [],
        errors: failed ? { 'plugin-willow': 'fictional refresh failed' } : {},
      }),
      [Symbol.asyncIterator]: () => frames[Symbol.asyncIterator](),
    }
    const raw = new ClaudeRuntime(
      () => query,
      async () => true,
    )
    const open = raw.start.bind(raw)
    raw.start = async (options) => {
      const handle = await open(options)
      vi.spyOn(handle, 'send').mockResolvedValue(undefined)
      return handle
    }
    let servers = [initial]
    const runtime = withManagedPluginAttachments(raw, {
      read: async () => ({ revision: String(servers.length), servers }),
      close: async () => {},
      observe: (event) => observations.push(event),
    })
    const handle = await runtime.start({ cwd: root, providerHome: root })
    cleanup.push(async () => {
      await handle.close()
      rmSync(root, { recursive: true, force: true })
    })
    servers = [initial, added]
    await handle.send('fictional turn after refresh')
    frames.push({
      type: 'system',
      subtype: 'init',
      session_id: 'fictional-claude',
      cwd: root,
      tools: ['mcp__plugin-fern__list', 'mcp__plugin-willow__list'],
      mcp_servers: servers.map(({ name }) => ({ name, status: 'connected' })),
    } as unknown as SDKMessage)
    await vi.waitFor(() => {
      const discoveries = observations.filter((event) => event.discovery)
      expect(discoveries.map((event) => event.discovery!.server)).toEqual([
        initial.name,
        added.name,
      ])
      expect(discoveries.map((event) => event.servers)).toEqual([[], []])
      expect(discoveries.every((event) => event.discovery!.route === null)).toBe(true)
    })
  },
)
it.each(['settles', 'stop', 'close'] as const)(
  'a pending Claude refresh keeps its message unsent until it %s',
  async (how) => {
    vi.useFakeTimers()
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'fictional-slow-refresh-')))
    const frames = new AsyncQueue<SDKMessage>()
    let finish!: () => void
    let firstRefresh = true
    const setMcpServers = vi.fn(
      (offered: Parameters<NonNullable<ClaudeQuery['setMcpServers']>>[0]) =>
        new Promise<{ added: string[]; removed: string[]; errors: Record<string, string> }>(
          (resolve) => {
            if (firstRefresh) {
              firstRefresh = false
              finish = () => resolve({ added: Object.keys(offered), removed: [], errors: {} })
            } else resolve({ added: Object.keys(offered), removed: [], errors: {} })
          },
        ),
    )
    const query: ClaudeQuery = {
      interrupt: async () => {},
      close: () => frames.close(),
      return: async () => frames.close(),
      setMcpServers,
      [Symbol.asyncIterator]: () => frames[Symbol.asyncIterator](),
    }
    const raw = new ClaudeRuntime(
      () => query,
      async () => true,
    )
    const open = raw.start.bind(raw)
    const sent = vi.fn(async () => {})
    raw.start = async (options) => {
      const handle = await open(options)
      vi.spyOn(handle, 'send').mockImplementation(sent)
      return handle
    }
    const initial = {
      name: 'plugin-fern',
      url: 'http://127.0.0.1:8123/mcp',
      capability: 'a'.repeat(64),
    }
    let servers: (typeof initial)[] = []
    let delayRead = false
    const wrapped = withManagedPluginAttachments(raw, {
      read: async () => {
        if (delayRead) await new Promise((resolve) => setTimeout(resolve, 10))
        return { revision: String(servers.length), servers }
      },
      close: async () => {},
    })
    const handle = await wrapped.start({ cwd: root, providerHome: root })
    cleanup.push(async () => {
      await handle.close()
      rmSync(root, { recursive: true, force: true })
    })
    servers = [initial]
    const sending = handle.send('fictional turn')
    let retrying: Promise<void> | undefined
    let refused: unknown
    void sending.catch((error) => {
      refused = error
    })
    await vi.advanceTimersByTimeAsync(PLUGIN_ATTACHMENT_WAIT_MS + 1)
    try {
      expect(setMcpServers).toHaveBeenCalledOnce()
      expect(refused).toBeUndefined()
      // Discovery changes proxy routes before it settles, so the old message budget cannot dispatch.
      expect(sent).not.toHaveBeenCalled()
      expect(handle.status()).toBe('working')
      if (how !== 'settles') {
        if (how === 'stop') await handle.interrupt()
        else await handle.close()
        await expect(sending).rejects.toMatchObject({
          name: 'Error',
          message: "Your message wasn't sent. Press Send to try again.",
        })
        expect(sent).not.toHaveBeenCalled()
        if (how === 'stop') {
          servers = [{ ...initial, name: 'plugin-willow' }]
          delayRead = true
          retrying = handle.send('a later turn')
          await vi.advanceTimersByTimeAsync(PLUGIN_ATTACHMENT_WAIT_MS + 1)
          expect(handle.status()).toBe('working')
          expect(sent).not.toHaveBeenCalled()
          expect(setMcpServers).toHaveBeenCalledOnce()
        }
      }
    } finally {
      finish()
      await sending.catch(() => {})
      await vi.advanceTimersByTimeAsync(10)
      await retrying
    }
    await vi.advanceTimersByTimeAsync(0)
    if (how === 'settles') expect(sent).toHaveBeenCalledExactlyOnceWith('fictional turn')
    else if (how === 'stop') expect(sent).toHaveBeenCalledExactlyOnceWith('a later turn')
    else expect(sent).not.toHaveBeenCalled()
    if (how === 'stop') {
      expect(setMcpServers).toHaveBeenCalledTimes(2)
      expect(Object.keys(setMcpServers.mock.lastCall?.[0] ?? {})).toEqual(['plugin-willow'])
    } else expect(setMcpServers).toHaveBeenCalledOnce()
  },
)
it('Claude uses its supported refresh and preserves the person server while replacing only the managed route', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fictional-claude-refresh-'))),
    providerHome = join(root, 'home')
  mkdirSync(providerHome)
  const frames = new AsyncQueue<SDKMessage>()
  const setMcpServers = vi.fn(async () => ({ added: [], removed: [], errors: {} }))
  const query: ClaudeQuery = {
    interrupt: async () => {},
    close: () => frames.close(),
    return: async () => frames.close(),
    setMcpServers,
    [Symbol.asyncIterator]: () => frames[Symbol.asyncIterator](),
  }
  const runtime = new ClaudeRuntime(
    () => query,
    async () => true,
  )
  const route = {
    name: 'plugin-fern',
    url: 'http://127.0.0.1:8123/mcp',
    capability: 'a'.repeat(64),
  }
  const owned: { handle?: SessionHandle } = {}
  cleanup.push(async () => {
    await owned.handle?.close()
    rmSync(root, { recursive: true, force: true })
  })
  const handle = await runtime.start({
    cwd: root,
    providerHome,
    managedPluginMcp: [route],
    externalMcp: {
      servers: [{ name: 'person-server', url: 'http://127.0.0.1:9234/mcp' }],
    },
  })
  owned.handle = handle
  await handle.refreshManagedPlugins!([{ ...route, name: 'plugin-willow' }])
  expect(setMcpServers).toHaveBeenCalledWith({
    'person-server': {
      type: 'http',
      url: 'http://127.0.0.1:9234/mcp',
      timeout: claudeToolCallLimitMs(),
    },
    'plugin-willow': {
      type: 'http',
      url: route.url,
      headers: { Authorization: `Bearer ${route.capability}` },
      timeout: claudeToolCallLimitMs(),
    },
  })
  await handle.refreshManagedPlugins!([])
  expect(setMcpServers).toHaveBeenLastCalledWith({
    'person-server': {
      type: 'http',
      url: 'http://127.0.0.1:9234/mcp',
      timeout: claudeToolCallLimitMs(),
    },
  })
})

it.each([false, true])(
  'refreshes Claude before a recovered tool call with the same conversation (route changed %s)',
  async (changed) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'fictional-claude-health-')))
    const frames = new AsyncQueue<SDKMessage>()
    let connected = true
    let currentRoute = {
      name: 'plugin-fern',
      url: 'http://127.0.0.1:8123/mcp',
      capability: 'a'.repeat(64),
    }
    let installedUrl = currentRoute.url
    const mcpServerStatus = vi.fn(async () => [
      { name: currentRoute.name, status: connected ? ('connected' as const) : ('failed' as const) },
      { name: 'person-server', status: 'failed' as const },
    ])
    const reconnectMcpServer = vi.fn(async () => {
      connected = true
    })
    const setMcpServers = vi.fn(
      async (servers: Parameters<NonNullable<ClaudeQuery['setMcpServers']>>[0]) => {
        const server = servers[currentRoute.name]!
        if (!('url' in server)) throw new Error('fictional managed server must use HTTP')
        // A replacement creates its own connection; the failed old endpoint cannot
        // authorize a reconnect of the new one. An unchanged endpoint still needs recovery.
        if (server.url !== installedUrl) connected = true
        installedUrl = server.url
        return { added: [], removed: [], errors: {} }
      },
    )
    const query: ClaudeQuery = Object.assign(
      {
        interrupt: async () => {},
        close: () => frames.close(),
        return: async () => frames.close(),
        setMcpServers,
        [Symbol.asyncIterator]: () => frames[Symbol.asyncIterator](),
      },
      { mcpServerStatus, reconnectMcpServer },
    )
    const raw = new ClaudeRuntime(
      () => query,
      async () => true,
    )
    const open = raw.start.bind(raw)
    const successfulCalls: string[] = []
    raw.start = async (options) => {
      const handle = await open(options)
      vi.spyOn(handle, 'send').mockImplementation(async () => {
        expect(connected).toBe(true)
        successfulCalls.push(installedUrl)
      })
      return handle
    }
    const resume = vi.spyOn(raw, 'resume')
    const runtime = withManagedPluginAttachments(raw, {
      read: async () => ({ revision: 'same', servers: [currentRoute] }),
      close: async () => {},
    })
    const handle = await runtime.start({ cwd: root, providerHome: root })
    cleanup.push(async () => {
      await handle.close()
      rmSync(root, { recursive: true, force: true })
    })
    frames.push({
      type: 'system',
      subtype: 'init',
      session_id: 'fictional-claude',
      cwd: root,
    } as unknown as SDKMessage)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const saved = handle.ref
    expect(saved?.sessionId).toBe('fictional-claude')
    await handle.send('fictional first tool call')
    expect(setMcpServers).not.toHaveBeenCalled()
    mcpServerStatus.mockClear()
    connected = false
    if (changed)
      currentRoute = {
        ...currentRoute,
        url: 'http://127.0.0.1:8124/mcp',
        capability: 'b'.repeat(64),
      }
    await handle.send('fictional recovered tool call')
    if (changed) {
      expect(mcpServerStatus).toHaveBeenCalledOnce()
      expect(reconnectMcpServer).not.toHaveBeenCalled()
    } else {
      expect(mcpServerStatus).toHaveBeenCalled()
      expect(reconnectMcpServer).toHaveBeenCalledWith('plugin-fern')
    }
    expect(handle.ref).toEqual(saved)
    expect(resume).not.toHaveBeenCalled()
    expect(successfulCalls).toEqual(['http://127.0.0.1:8123/mcp', currentRoute.url])
    const refreshes = setMcpServers.mock.calls.length
    await handle.send('fictional healthy following call')
    expect(setMcpServers).toHaveBeenCalledTimes(refreshes)
    expect(reconnectMcpServer).toHaveBeenCalledTimes(changed ? 0 : 1)
  },
)

it.each(['pending', 'needs-auth', 'disabled', 'missing'] as const)(
  'unknown Claude status %s cannot authorize a reconnect',
  async (status) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'fictional-claude-unknown-')))
    const frames = new AsyncQueue<SDKMessage>()
    const reconnectMcpServer = vi.fn(async () => {})
    const setMcpServers = vi.fn(async () => ({ added: [], removed: [], errors: {} }))
    const query: ClaudeQuery = Object.assign(
      {
        interrupt: async () => {},
        close: () => frames.close(),
        return: async () => frames.close(),
        setMcpServers,
        [Symbol.asyncIterator]: () => frames[Symbol.asyncIterator](),
      },
      {
        mcpServerStatus: async () =>
          status === 'missing' ? [] : [{ name: 'plugin-fern', status }],
        reconnectMcpServer,
      },
    )
    const raw = new ClaudeRuntime(
      () => query,
      async () => true,
    )
    const open = raw.start.bind(raw),
      sent = vi.fn(async () => {})
    raw.start = async (options) => {
      const handle = await open(options)
      vi.spyOn(handle, 'send').mockImplementation(sent)
      return handle
    }
    const route = {
      name: 'plugin-fern',
      url: 'http://127.0.0.1:8123/mcp',
      capability: 'a'.repeat(64),
    }
    const runtime = withManagedPluginAttachments(raw, {
      read: async () => ({ revision: 'same', servers: [route] }),
      close: async () => {},
    })
    const handle = await runtime.start({ cwd: root, providerHome: root })
    cleanup.push(async () => {
      await handle.close()
      rmSync(root, { recursive: true, force: true })
    })
    await handle.send('fictional ordinary turn')
    expect(reconnectMcpServer).not.toHaveBeenCalled()
    expect(setMcpServers).not.toHaveBeenCalled()
    expect(sent).toHaveBeenCalledOnce()
  },
)
