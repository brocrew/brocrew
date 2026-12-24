import { expect, it } from 'vitest'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

const USE_IT =
  'so nothing was asked. Use its tools. If you do not have them yet, they come when this conversation next starts; carry on without them until then.'

/** An agent asks for a server through its real tool, in a workspace that already has some. */
async function asking(
  run: (
    ask: (name: string, url: string) => Promise<{ text: string; detail: unknown }>,
    world: McpRequestWorld,
  ) => Promise<void>,
): Promise<void> {
  const world = mcpRequestWorld()
  try {
    const host = world.host()
    const asker = await world.open(host)
    const tool = agentToolsFor(host, asker).tools.find((one) => one.name === 'request_mcp_server')
    await run(async (name, url) => {
      const answer = await tool!.call({ name, url, reaches: 'Read fictional notes.' })
      expect(answer.structured).toMatchObject({ rail: 'server-already-registered' })
      expect(world.store.mcpServerRequestsWaiting()).toEqual([])
      return { text: answer.text, detail: answer.structured?.detail }
    }, world)
  } finally {
    await world.cleanup()
  }
}

it('tells the agent to use the server it asked for, under either name', () =>
  asking(async (ask, world) => {
    const server = await world.server()
    world.store.registerExternalMcpServer({ name: 'notes', url: server.url, reach: 'restricted' })

    const same = await ask('notes', server.url)
    expect(same.detail).toEqual({ name: 'notes' })
    expect(same.text).toContain(`a server called “notes” is already registered, ${USE_IT}`)

    const renamed = await ask('other', server.url)
    expect(renamed.detail).toEqual({ name: 'notes', address: server.url })
    expect(renamed.text).toContain(
      `the server at ${server.url} is already registered, as “notes”, ${USE_IT}`,
    )
    expect(server.connections).toBe(0)
  }))

it('asks for another name when only the name is taken', () =>
  asking(async (ask, { store }) => {
    store.registerExternalMcpServer({
      name: 'notes',
      url: 'http://127.0.0.1:8101/mcp',
      reach: 'everyone',
    })
    const taken = await ask('notes', 'http://127.0.0.1:8102/mcp')
    expect(taken.detail).toEqual({ name: 'notes', differentServer: true })
    expect(taken.text).toContain(
      'a server at another address is already registered as “notes”, so nothing was asked. Ask again with another name.',
    )
    expect(taken.text).not.toContain('Use its tools')
  }))

it('names the server at the address asked for when another holds the name', () =>
  asking(async (ask, { store }) => {
    store.registerExternalMcpServer({
      name: 'notes',
      url: 'http://127.0.0.1:8101/mcp',
      reach: 'everyone',
    })
    store.registerExternalMcpServer({
      name: 'search',
      url: 'http://127.0.0.1:8102/mcp',
      reach: 'everyone',
    })
    expect((await ask('notes', 'http://127.0.0.1:8102/mcp')).text).toContain('as “search”')
  }))

it.each(['http://localhost/mcp#fragment', 'http://[::1]:80/mcp', 'http://127.0.0.1:80/mcp'])(
  'treats %s as the registered local address',
  (url) =>
    asking(async (ask, { store }) => {
      const url80 = 'http://127.0.0.1:80/mcp'
      const row = store.registerExternalMcpServer({
        name: 'notes',
        url: url80,
        reach: 'restricted',
      })
      const answer = await ask('other', url)
      expect(answer.detail).toEqual({ name: 'notes', address: new URL(url).href })
      expect(answer.text).toContain('already registered, as “notes”')
      expect(store.externalMcpServers()).toEqual([row])
    }),
)
