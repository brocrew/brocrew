import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import type { RuntimeChangeMessage } from '../src/shared/runtime-ipc'
import { mcpRequestWorld, type McpRequestWorld } from './helpers/mcp-server-request-world'

describe('an MCP decision reports only its durable ending', () => {
  let world: McpRequestWorld
  let host: RuntimeHost
  let asker: string
  beforeEach(async () => {
    world = mcpRequestWorld()
    host = await world.host()
    asker = await world.open(host)
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await world.cleanup()
  })
  async function ask(url: string) {
    const tool = agentToolsFor(host, asker).tools.find((one) => one.name === 'request_mcp_server')!
    const answer = await tool.call({
      name: 'fictional-notes',
      url,
      reaches: 'Read fictional notes.',
      who_gets_it: 'only-these-agents',
      agents: ['writer'],
    })
    expect(answer.structured).toMatchObject({ outcome: 'ok' })
    return answer.structured!.request as string
  }
  const decide = (id: string, approve = true, on = host) =>
    executeRuntimeCommand(on, world.window, {
      kind: 'decideMcpServerRequest',
      requestId: id,
      approve,
    })
  const endings = (id: string) =>
    world
      .ledger(asker)
      .filter((one) => one.type === 'mcp_server_request_settled' && one.requestId === id)

  it('still attempts the approval notice when its separate roster announcement fails', async () => {
    const server = await world.server()
    const id = await ask(server.url)
    const followups = host as unknown as {
      theWorldMoved(what: RuntimeChangeMessage['what']): void
      tellTheAskerItWasApproved(...args: unknown[]): Promise<boolean>
    }
    const announce = followups.theWorldMoved.bind(followups)
    const notice = vi.spyOn(followups, 'tellTheAskerItWasApproved')
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let failed = false
    vi.spyOn(followups, 'theWorldMoved').mockImplementation((what) => {
      if (what === 'agents' && !failed) {
        failed = true
        throw new Error('fictional roster announcement failure')
      }
      announce(what)
    })

    expect(await decide(id)).toMatchObject({ outcome: 'taken' })
    expect(endings(id)).toMatchObject([{ ending: 'approved' }])
    expect(world.store.externalMcpServers()).toMatchObject([{ name: 'fictional-notes' }])
    expect(notice).toHaveBeenCalledTimes(1)
    expect(warning).toHaveBeenCalledWith(
      'runtime host could not announce fictional-notes: fictional roster announcement failure',
    )
    expect(warning.mock.calls.some(([text]) => String(text).includes('could not tell'))).toBe(false)
  })

  it('awaits the named eligibility read and retains the committed approval when that read fails', async () => {
    const server = await world.server()
    const id = await ask(server.url)
    const cause = new Error('fictional eligibility read failure')
    const read = vi
      .spyOn(world.database.work, 'mcpAskerReceivesServer')
      .mockRejectedValueOnce(cause)
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const notices = host as unknown as {
      tellTheAsker(...args: unknown[]): boolean
      reopenForItsTools(...args: unknown[]): boolean
    }
    const told = vi.spyOn(notices, 'tellTheAsker').mockReturnValue(true)
    const reopen = vi.spyOn(notices, 'reopenForItsTools').mockReturnValue(true)
    expect(await decide(id)).toMatchObject({ outcome: 'taken' })
    expect(read).toHaveBeenCalledWith(asker, 'fictional-notes')
    expect(endings(id)).toMatchObject([{ ending: 'approved' }])
    expect(world.store.externalMcpServers()).toHaveLength(1)
    expect(told).not.toHaveBeenCalled()
    expect(reopen).not.toHaveBeenCalled()
    expect(warning).toHaveBeenCalledWith(
      'runtime host registered fictional-notes but could not tell the conversation that asked: fictional eligibility read failure',
    )
  })

  it('keeps the card open when the second take-down waiting read fails, then accepts the next press', async () => {
    const server = await world.server()
    const id = await ask(server.url)
    world.store.registerExternalMcpServer({
      name: 'fictional-notes',
      url: server.url,
      reach: 'everyone',
    })
    const cause = new Error('fictional second take-down waiting failure')
    const original = world.store.mcpServerRequestsWaiting.bind(world.store)
    let reads = 0
    const read = vi.spyOn(world.store, 'mcpServerRequestsWaiting').mockImplementation(() => {
      if (++reads === 3) throw cause
      return original()
    })
    expect(await decide(id)).toMatchObject({ outcome: 'refused', stillOpen: true })
    expect(reads).toBe(3)
    read.mockRestore()
    expect(endings(id)).toEqual([])
    expect(world.store.mcpServerRequestsWaiting()).toHaveLength(1)
    expect(world.store.externalMcpServers()).toHaveLength(1)
    expect(server.requests).toBe(0)
    expect(await decide(id)).toMatchObject({
      outcome: 'refused',
      stillOpen: false,
      reason: expect.stringContaining(
        'already registered, so this request was taken down instead.',
      ),
    })
    expect(endings(id)).toMatchObject([{ ending: 'superseded' }])
  })

  it('joins an accepted discovery and decision before closing the admitted writer', async () => {
    const server = await world.server()
    const id = await ask(server.url)
    const discovery = world.gate()
    server.holdUntil(discovery.promise, 1)
    const approval = decide(id)
    await expect.poll(() => server.requests).toBe(1)
    let closed = false
    const quitting = host.closeAll().then(async () => {
      await world.closeDatabase()
      closed = true
    })
    try {
      expect(host.closing).toBe(true)
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(closed).toBe(false)
      expect(world.db.open).toBe(true)
      discovery.release()
      expect(await approval).toMatchObject({ outcome: 'taken' })
      await quitting
      expect(closed).toBe(true)
      expect(world.db.open).toBe(false)
      host = await world.restart()
      expect(world.store.externalMcpServers()).toMatchObject([{ name: 'fictional-notes' }])
      expect(endings(id)).toMatchObject([{ ending: 'approved' }])
    } finally {
      discovery.release()
      await Promise.allSettled([approval, quitting])
    }
  })

  it('publishes the settled row only after its native command acknowledgement', async () => {
    const server = await world.server()
    const id = await ask(server.url)
    const entered = world.gate()
    const acknowledged = world.gate()
    const record = world.database.work.recordMcpApproval.bind(world.database.work)
    vi.spyOn(world.database.work, 'recordMcpApproval').mockImplementation(async (input) => {
      const committed = await record(input)
      entered.release()
      await acknowledged.promise
      return committed
    })
    const shown = () =>
      world.window.messages.filter(
        ({ event }) => event.type === 'mcp_server_request_settled' && event.requestId === id,
      )
    const approval = decide(id)
    await entered.promise
    try {
      expect(endings(id)).toMatchObject([{ ending: 'approved' }])
      expect(world.store.externalMcpServers()).toMatchObject([{ name: 'fictional-notes' }])
      expect(shown()).toEqual([])
      acknowledged.release()
      expect(await approval).toMatchObject({ outcome: 'taken' })
      expect(shown()).toHaveLength(1)
    } finally {
      acknowledged.release()
      await Promise.allSettled([approval])
    }
  })

  it('joins an accepted decision at close without sending its held row to the stopped life', async () => {
    const server = await world.server()
    const id = await ask(server.url)
    const entered = world.gate()
    const acknowledged = world.gate()
    const record = world.database.work.recordMcpApproval.bind(world.database.work)
    vi.spyOn(world.database.work, 'recordMcpApproval').mockImplementation(async (input) => {
      const committed = await record(input)
      entered.release()
      await acknowledged.promise
      return committed
    })
    const approval = decide(id)
    await entered.promise
    let closed = false
    const closing = host.closeAll().then(() => {
      closed = true
    })
    try {
      expect(host.closing).toBe(true)
      expect(closed).toBe(false)
      acknowledged.release()
      expect(await approval).toMatchObject({ outcome: 'taken' })
      await closing
      expect(closed).toBe(true)
      expect(endings(id)).toMatchObject([{ ending: 'approved' }])
      expect(
        world.window.messages.filter(
          ({ event }) => event.type === 'mcp_server_request_settled' && event.requestId === id,
        ),
      ).toEqual([])
    } finally {
      acknowledged.release()
      await Promise.allSettled([approval, closing])
    }
  })

  it('a refusal winning on another host during discovery prevents the fresh insert and grants', async () => {
    const server = await world.server()
    const id = await ask(server.url)
    const gate = world.gate()
    server.holdUntil(gate.promise, 1)
    const approval = decide(id)
    void approval.catch(() => undefined)
    await expect.poll(() => server.requests).toBe(1)
    const other = await world.host()
    expect(await decide(id, false, other)).toEqual({
      outcome: 'taken',
      reason: 'Refused. Nothing was registered.',
    })
    expect(endings(id)).toMatchObject([{ ending: 'refused' }])
    gate.release()
    expect(await approval).toEqual({
      outcome: 'refused',
      reason: 'somebody answered that request first',
      stillOpen: false,
    })
    expect(world.store.externalMcpServers()).toEqual([])
    expect(world.store.externalMcpServersFor('writer')).toEqual([])
    expect(endings(id)).toHaveLength(1)
    expect(world.sent.map((one) => one.text).join('')).not.toContain('The person approved')
  })

  it('a SQLite ending fault rolls back the inserted server and grants before any approval acknowledgment', async () => {
    const server = await world.server()
    const id = await ask(server.url)
    await host.close(asker, world.window)
    world.db.exec(`CREATE TRIGGER fictional_ending_fault BEFORE INSERT ON events
      WHEN NEW.type = 'mcp_server_request_settled'
      BEGIN SELECT RAISE(ABORT, 'fictional ending fault'); END`)
    expect(await decide(id)).toMatchObject({ outcome: 'refused', stillOpen: true })
    expect(endings(id)).toEqual([])
    expect(world.store.externalMcpServers()).toEqual([])
    expect(world.store.externalMcpServersFor('writer')).toEqual([])
    expect(world.store.mcpServerRequestsWaiting()).toHaveLength(1)
    expect(world.sent).toEqual([])
    world.db.exec('DROP TRIGGER fictional_ending_fault')
    expect(await decide(id)).toMatchObject({ outcome: 'taken' })
    await expect.poll(() => endings(id)).toMatchObject([{ ending: 'approved' }])
    expect(world.store.externalMcpServers()).toHaveLength(1)
    expect(world.store.externalMcpServersFor('writer')).toEqual(world.store.externalMcpServers())
    expect(endings(id)).toHaveLength(1)
  })

  it.each(['refusal', 'collision'] as const)(
    'a live %s append failure cannot settle the card or deliver a completed notice',
    async (why) => {
      const server = await world.server(why === 'collision' ? ['list_tasks'] : ['read_notes'])
      const id = await ask(server.url)
      const append = world.store.append.bind(world.store)
      vi.spyOn(world.store, 'append').mockImplementation((...values) => {
        if (values[2].type === 'mcp_server_request_settled')
          throw new Error('fictional ending write failed')
        return append(...values)
      })
      const result = await decide(id, why === 'collision').then(
        (ack) => ({ ack, error: null }),
        (error: unknown) => ({ ack: null, error }),
      )
      if (result.ack !== null)
        expect(result.ack).toMatchObject({ outcome: 'refused', stillOpen: true })
      else expect(result.error).toBeInstanceOf(Error)
      expect(endings(id)).toEqual([])
      expect(world.store.mcpServerRequestsWaiting()).toHaveLength(1)
      expect(world.store.externalMcpServers()).toEqual([])
      expect(world.sent.map((one) => one.text).join('')).not.toContain(
        why === 'collision' ? 'BroCrew could not register' : 'The person refused request',
      )
    },
  )
})
