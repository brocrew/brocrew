import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpServerBook } from '../src/main/database/mcp-servers'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

/**
 * Card 327 W0: the MCP server doors write through awaited commands. Here each command starts a
 * turn later, as it will once the writer runs on its own worker, so a door that does not await
 * one answers before its write: every expectation below is read the moment the door answers.
 */
function aTurnLater(book: McpServerBook): McpServerBook {
  const later = () => new Promise<void>((resolve) => setImmediate(resolve))
  return {
    setExternalMcpServers: async (...said) => (await later(), book.setExternalMcpServers(...said)),
    registerExternalMcpServer: async (...said) => (
      await later(),
      book.registerExternalMcpServer(...said)
    ),
    removeExternalMcpServer: async (...said) => (
      await later(),
      book.removeExternalMcpServer(...said)
    ),
    approveARequest: async (...said) => (await later(), book.approveARequest(...said)),
    settleARequest: async (...said) => (await later(), book.settleARequest(...said)),
  }
}

describe('the MCP server doors answer only after their writes', () => {
  let world: McpRequestWorld
  let host: RuntimeHost
  let asker: string
  let book: { book: McpServerBook }
  beforeEach(async () => {
    world = mcpRequestWorld()
    host = world.host()
    const doors = (host as unknown as { mcpServerRequests: { book: McpServerBook } })
      .mcpServerRequests
    doors.book = aTurnLater(doors.book)
    book = doors
    asker = await world.open(host)
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await world.cleanup()
  })

  async function ask(url: string, whoGetsIt: 'everyone' | 'only-these-agents' = 'everyone') {
    const tool = agentToolsFor(host, asker).tools.find((one) => one.name === 'request_mcp_server')!
    const answer = await tool.call({
      name: 'fictional-notes',
      url,
      reaches: 'Read fictional notes.',
      who_gets_it: whoGetsIt,
      ...(whoGetsIt === 'everyone' ? {} : { agents: ['writer'] }),
    })
    expect(answer.structured).toMatchObject({ outcome: 'ok' })
    return answer.structured!.request as string
  }
  const decide = (requestId: string, approve: boolean) =>
    executeRuntimeCommand(host, world.window, {
      kind: 'decideMcpServerRequest',
      requestId,
      approve,
    })
  const endings = (requestId: string) =>
    world
      .ledger(asker)
      .filter((one) => one.type === 'mcp_server_request_settled' && one.requestId === requestId)

  it('an approval has registered, granted and settled the request when it answers', async () => {
    const server = await world.server()
    const id = await ask(server.url, 'only-these-agents')
    const answer = await decide(id, true)
    expect(answer).toMatchObject({ outcome: 'taken' })
    expect((answer as { reason: string }).reason).toMatch(/^Registered\./u)
    expect(world.store.externalMcpServers().map((one) => one.name)).toEqual(['fictional-notes'])
    expect(world.store.externalMcpServersFor('writer').map((one) => one.name)).toEqual([
      'fictional-notes',
    ])
    expect(endings(id)).toMatchObject([{ ending: 'approved' }])
  })

  it('a refusal has settled the request when it answers, and registers nothing', async () => {
    const server = await world.server()
    const id = await ask(server.url)
    expect(await decide(id, false)).toEqual({
      outcome: 'taken',
      reason: 'Refused. Nothing was registered.',
    })
    expect(endings(id)).toMatchObject([{ ending: 'refused' }])
    expect(world.store.externalMcpServers()).toEqual([])
  })

  it('a person registering the name has taken the request down when Add answers', async () => {
    const server = await world.server()
    const id = await ask(server.url)
    await executeRuntimeCommand(host, world.window, {
      kind: 'registerExternalMcpServer',
      name: 'fictional-notes',
      url: server.url,
      reach: 'everyone',
    })
    expect(world.store.externalMcpServers()).toHaveLength(1)
    expect(endings(id)).toMatchObject([{ ending: 'superseded' }])
  })

  it('setting and removing a server have written when they answer', async () => {
    const server = await world.server()
    const row = await host.registerExternalMcpServer({
      name: 'fictional-notes',
      url: server.url,
      reach: 'restricted',
    })
    const saved = await executeRuntimeCommand(host, world.window, {
      kind: 'setExternalMcpServers',
      profileId: 'writer',
      externalMcpServerIds: [row.id],
    })
    expect(saved).toMatchObject({ externalMcpServerIds: [row.id] })
    expect(world.store.externalMcpServersFor('writer').map((one) => one.id)).toEqual([row.id])
    expect(
      await executeRuntimeCommand(host, world.window, {
        kind: 'removeExternalMcpServer',
        serverId: row.id,
      }),
    ).toBe(true)
    expect(world.store.externalMcpServers()).toEqual([])
    expect(world.store.externalMcpServersFor('writer')).toEqual([])
  })

  it('the running asker takes no ordinal the settled row holds while the command resolves', async () => {
    const server = await world.server()
    const id = await ask(server.url)
    // Between the settled row's commit and the command's answer, the running asker takes its next
    // ordinal from its own counter, as a compaction's note or a write failure does.
    const live = host as unknown as {
      slots: Map<string, { session: { ordinal: number } | null }>
    }
    let tookInTheGap: number | null = null
    const settle = book.book.settleARequest.bind(book.book)
    book.book = {
      ...book.book,
      settleARequest: async (said) => {
        const settled = await settle(said)
        tookInTheGap = live.slots.get(asker)!.session!.ordinal++
        return settled
      },
    }
    expect(await decide(id, false)).toEqual({
      outcome: 'taken',
      reason: 'Refused. Nothing was registered.',
    })
    const ending = world.store
      .events(asker)
      .find((row) => row.event.type === 'mcp_server_request_settled')!
    expect(tookInTheGap).toBeGreaterThan(ending.ordinal)
  })
})
