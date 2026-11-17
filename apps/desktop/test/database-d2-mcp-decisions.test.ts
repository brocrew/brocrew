import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { McpAskerRecording } from '../src/main/database/work'
import { createSqliteMcpDecisionCommands } from '../src/main/database/sqlite/work/mcp-decisions'
import type { McpServerRequestWaiting } from '../src/shared/mcp-server-requests'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const PERSON = { who: 'a-person' as const }
const READY = { is: 'ready' as const, minimumOrdinal: 8 }

describe('MCP decisions through whole async database commands', () => {
  let database: AppDatabase
  let store: SessionStore
  let commands: ReturnType<typeof createSqliteMcpDecisionCommands>
  let waiting: McpServerRequestWaiting

  function approve(asker: McpAskerRecording = READY) {
    return commands.recordMcpApproval({ waiting, offered: ['read_notes'], by: PERSON, asker })
  }

  function settle(asker: McpAskerRecording = READY) {
    return commands.recordMcpSettlement({
      waiting, ending: 'refused', by: PERSON, said: {}, asker,
    })
  }

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    store.create({ id: 'owner', provider: 'claude', profileId: 'owner', cwd: '/fictional', approvalMode: 'ask' })
    store.append('owner', 0, {
      type: 'mcp_server_requested', requestId: 'msreq_notes', name: 'fictional-notes',
      url: 'http://localhost:80/mcp#fragment', reaches: 'Read fictional notes.',
      whoGetsIt: 'only-these-agents', agents: ['owner', 'missing'], requestedBy: 'owner',
    }, 10)
    waiting = store.mcpServerRequestsWaiting()[0]!
    commands = createSqliteMcpDecisionCommands(store, () => 20)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  it('acknowledges registration, grants and settlement in one commit with plain publication facts', async () => {
    const commits = vi.fn()
    const stop = store.onCommitted(commits)
    try {
      const recorded = await approve()
      expect(recorded.is).toBe('approved')
      if (recorded.is !== 'approved') throw new Error('approval did not commit')
      expect(recorded.granted).toEqual(['owner'])
      expect(recorded.notGiven).toEqual(['missing'])
      expect(recorded.entry).toMatchObject({ sessionId: 'owner', ordinal: 8, at: 20 })
      expect(recorded.entry.event).toMatchObject({ ending: 'approved', offered: ['read_notes'], notGiven: ['missing'] })
      expect(store.externalMcpServersFor('owner')).toEqual([recorded.row])
      expect(store.mcpServerRequestsWaiting()).toEqual([])
      expect(commits).toHaveBeenCalledTimes(1)
      expect(structuredClone(recorded)).toEqual(recorded)
    } finally {
      stop()
    }
  })

  it('rolls back registration and grants when the asker is starting', async () => {
    const committed = vi.fn()
    const stop = store.onCommitted(committed)
    try {
      expect(await approve({ is: 'starting' })).toEqual({ is: 'starting' })
      expect(store.externalMcpServers()).toEqual([])
      expect(store.externalMcpServersFor('owner')).toEqual([])
      expect(store.mcpServerRequestsWaiting()).toHaveLength(1)
      expect(committed).not.toHaveBeenCalled()
    } finally {
      stop()
    }
  })

  it.each(['approval', 'settlement'] as const)('attempts its own %s after an unrelated earlier native write failed', async (operation) => {
    database.exec(`CREATE TRIGGER fictional_earlier_failure BEFORE INSERT ON events
      WHEN NEW.type = 'work_retitled'
      BEGIN SELECT RAISE(ABORT, 'fictional earlier write failure'); END`)
    expect(() => store.atomically(() => store.append('owner', 1, {
      type: 'work_retitled', piece: store.rootOf('owner')!.piece, title: 'Earlier', by: 'owner',
    }, 15))).toThrow('fictional earlier write failure')
    if (operation === 'approval') {
      expect(await approve()).toMatchObject({ is: 'approved' })
      expect(store.externalMcpServers()).toHaveLength(1)
    } else {
      expect(await settle()).toMatchObject({ is: 'settled', as: 'refused' })
      expect(store.externalMcpServers()).toEqual([])
    }
    expect(store.mcpServerRequestsWaiting()).toEqual([])
  })

  it('rolls back actual registration and grants if the settlement insert fails', async () => {
    database.exec(`CREATE TRIGGER fictional_mcp_failure BEFORE INSERT ON events
      WHEN NEW.type = 'mcp_server_request_settled'
      BEGIN SELECT RAISE(ABORT, 'fictional MCP settlement failure'); END`)
    await expect(approve()).rejects.toThrow('fictional MCP settlement failure')
    expect(store.externalMcpServers()).toEqual([])
    expect(store.externalMcpServersFor('owner')).toEqual([])
    expect(store.mcpServerRequestsWaiting()).toHaveLength(1)
    database.exec('DROP TRIGGER fictional_mcp_failure')
    expect(await approve()).toMatchObject({ is: 'approved' })
    expect(store.mcpServerRequestsWaiting()).toEqual([])
  })

  it('does not register or settle an already decided request again', async () => {
    const [first, second] = await Promise.all([approve(), approve()])
    expect(first.is).toBe('approved')
    expect(second).toEqual({ is: 'gone' })
    expect(await settle()).toEqual({ is: 'gone' })
    expect(store.externalMcpServers()).toHaveLength(1)
    expect(store.events('owner').filter((row) => row.event.type === 'mcp_server_request_settled')).toHaveLength(1)
  })

  it('preserves equivalent loopback/default-port/fragment address collision semantics', async () => {
    store.registerExternalMcpServer({ name: 'other-notes', url: 'http://127.0.0.9/mcp', reach: 'everyone' })
    expect(await approve()).toMatchObject({
      is: 'settled', as: 'could-not-register',
      entry: { event: { ending: 'could-not-register', by: PERSON } },
    })
    expect(store.externalMcpServers().map((row) => row.name)).toEqual(['other-notes'])
    expect(store.mcpServerRequestsWaiting()).toEqual([])
  })

  it('finishes a previously registered name as superseded in the separate original ending cut', async () => {
    store.registerExternalMcpServer({ name: 'fictional-notes', url: 'http://localhost:81/other', reach: 'everyone' })
    const cuts = vi.spyOn(store, 'atomically')
    expect(await approve()).toMatchObject({
      is: 'settled', as: 'superseded', entry: { event: { ending: 'superseded', by: PERSON } },
    })
    expect(cuts).toHaveBeenCalledTimes(2)
    expect(store.mcpServerRequestsWaiting()).toEqual([])
    expect(store.events('owner')).toHaveLength(2)
  })

  it('settles as superseded by the person when its name was registered meanwhile', async () => {
    store.registerExternalMcpServer({ name: 'fictional-notes', url: 'http://localhost:81/other', reach: 'everyone' })
    const recorded = await commands.recordMcpSettlement({
      waiting, ending: 'could-not-register', by: { who: 'the-app-itself' },
      said: { why: 'An earlier reason.' }, asker: READY,
    })
    expect(recorded).toMatchObject({
      is: 'settled', as: 'superseded',
      entry: { event: { ending: 'superseded', by: PERSON } },
    })
    if (recorded.is !== 'settled') throw new Error('settlement did not commit')
    expect(recorded.entry.event).not.toHaveProperty('why')
    expect(store.mcpServerRequestsWaiting()).toEqual([])
  })

  it('writes nothing when a non-approval finds its asker starting', async () => {
    expect(await settle({ is: 'starting' })).toEqual({ is: 'starting' })
    expect(store.events('owner')).toHaveLength(1)
    expect(store.mcpServerRequestsWaiting()).toHaveLength(1)
  })

  it('keeps an everyone approval distinct from per-agent grants', async () => {
    store.append('owner', 1, {
      type: 'mcp_server_requested',
      requestId: 'msreq_everyone',
      name: 'everyone-notes',
      url: 'http://localhost:82/mcp',
      reaches: 'Read fictional notes.',
      whoGetsIt: 'everyone',
      requestedBy: 'owner',
    }, 11)
    waiting = store.mcpServerRequestsWaiting().find((one) => one.requested.requestId === 'msreq_everyone')!
    const grants = vi.spyOn(store, 'grantExternalMcpServer')
    const recorded = await approve()
    expect(recorded).toMatchObject({ is: 'approved', granted: null, notGiven: [] })
    expect(grants).not.toHaveBeenCalled()
    expect(store.mcpServerRequestsWaiting().map((one) => one.requested.requestId)).toEqual(['msreq_notes'])
  })

  it('keeps a request open when a refusal append fails', async () => {
    database.exec(`CREATE TRIGGER fictional_refusal_failure BEFORE INSERT ON events
      WHEN NEW.type = 'mcp_server_request_settled'
      BEGIN SELECT RAISE(ABORT, 'fictional refusal failure'); END`)
    await expect(settle()).rejects.toThrow('fictional refusal failure')
    expect(store.mcpServerRequestsWaiting()).toHaveLength(1)
    expect(store.externalMcpServers()).toEqual([])
  })

  describe('the original take-down preflight and second native waiting cut', () => {
    beforeEach(() => {
      store.registerExternalMcpServer({
        name: 'fictional-notes',
        url: waiting.requested.url,
        reach: 'everyone',
      })
    })
    const takeDown = () => commands.takeDownMcpRequest({ requestId: 'msreq_notes', asker: READY })

    it.each(['waiting', 'registry', 'second waiting'] as const)(
      'retains the raw %s read failure and its transaction/clock cut, then permits the next attempt',
      async (fault) => {
        const cause = new Error(`fictional ${fault} read failure`)
        const clock = vi.fn(() => 20)
        commands = createSqliteMcpDecisionCommands(store, clock)
        const transaction = vi.spyOn(store, 'atomically')
        const next = vi.spyOn(store, 'nextOrdinal')
        const append = vi.spyOn(store, 'append')
        const originalWaiting = store.mcpServerRequestsWaiting.bind(store)
        const originalRegistry = store.externalMcpServers.bind(store)
        const waitingCuts: number[] = []
        const registryCuts: number[] = []
        const reading = vi.spyOn(store, 'mcpServerRequestsWaiting').mockImplementation(() => {
          waitingCuts.push(transaction.mock.calls.length)
          if (
            (fault === 'waiting' && waitingCuts.length === 1) ||
            (fault === 'second waiting' && waitingCuts.length === 2)
          )
            throw cause
          return originalWaiting()
        })
        const registry = vi.spyOn(store, 'externalMcpServers').mockImplementation(() => {
          registryCuts.push(transaction.mock.calls.length)
          if (fault === 'registry') throw cause
          return originalRegistry()
        })
        await expect(takeDown()).rejects.toBe(cause)
        expect(transaction).toHaveBeenCalledTimes(fault === 'second waiting' ? 1 : 0)
        expect(waitingCuts).toEqual(fault === 'second waiting' ? [0, 1] : [0])
        expect(registryCuts).toEqual(fault === 'waiting' ? [] : [0])
        expect(next).not.toHaveBeenCalled()
        expect(clock).not.toHaveBeenCalled()
        expect(append).not.toHaveBeenCalled()
        reading.mockRestore()
        registry.mockRestore()
        expect(store.mcpServerRequestsWaiting()).toHaveLength(1)
        expect(await takeDown()).toMatchObject({
          is: 'settled',
          as: 'superseded',
          entry: { ordinal: 8, at: 20 },
        })
        expect(clock).toHaveBeenCalledTimes(1)
        expect(store.mcpServerRequestsWaiting()).toEqual([])
      },
    )

    it('keeps the second waiting check distinct without a new wasMade read', async () => {
      const clock = vi.fn(() => 20)
      commands = createSqliteMcpDecisionCommands(store, clock)
      vi.spyOn(store, 'mcpServerRequestsWaiting')
        .mockReturnValueOnce([waiting])
        .mockReturnValueOnce([])
      const wasMade = vi.spyOn(store, 'mcpServerRequestWasMade')
      const append = vi.spyOn(store, 'append')
      expect(await takeDown()).toEqual({ is: 'gone', wasMade: true })
      expect(wasMade).not.toHaveBeenCalled()
      expect(append).not.toHaveBeenCalled()
      expect(clock).not.toHaveBeenCalled()
    })
  })
})
