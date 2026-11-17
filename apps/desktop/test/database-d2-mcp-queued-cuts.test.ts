import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { createSqliteMcpDecisionCommands } from '../src/main/database/sqlite/work/mcp-decisions'
import { createDatabaseCompletionOrder } from '../src/main/database/frontend/completion-order'
import type { McpServerRequestWaiting } from '../src/shared/mcp-server-requests'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const PERSON = { who: 'a-person' as const }
const READY = { is: 'ready' as const, minimumOrdinal: 1 }

describe('MCP queued decisions retain their original unsuspended native cuts', () => {
  let database: AppDatabase
  let store: SessionStore
  let commands: ReturnType<typeof createSqliteMcpDecisionCommands>
  let waiting: McpServerRequestWaiting

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    store.create({ id: 'owner', provider: 'claude', cwd: '/fictional', approvalMode: 'ask', profileId: 'owner' })
    store.append('owner', 0, {
      type: 'mcp_server_requested', requestId: 'msreq_queued', name: 'fictional-notes',
      url: 'http://localhost:8765/mcp', reaches: 'Read fictional notes.',
      whoGetsIt: 'only-these-agents', agents: ['owner'], requestedBy: 'owner',
    }, 1)
    waiting = store.mcpServerRequestsWaiting()[0]!
    commands = createSqliteMcpDecisionCommands(store, () => 20)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  function takeDown(asker = READY) {
    return commands.takeDownMcpRequest({ requestId: waiting.requested.requestId, asker })
  }

  function approve() {
    return commands.recordMcpApproval({ waiting, offered: ['read_notes'], by: PERSON, asker: READY })
  }

  function aBlockedOrder() {
    const order = createDatabaseCompletionOrder()
    let release!: () => void
    const barrier = new Promise<void>((resolve) => { release = resolve })
    const first = order.accept(() => barrier, () => undefined)
    return { order, first, release }
  }

  it('leaves the request open when its registered name was removed before the queued turn', async () => {
    const registered = store.registerExternalMcpServer({ name: 'fictional-notes', url: 'http://localhost:8766/mcp', reach: 'everyone' })!
    const held = aBlockedOrder()
    const result = held.order.accept(() => takeDown(), () => undefined)
    try { store.removeExternalMcpServer(registered.id) }
    finally { held.release() }
    expect(await result).toEqual({ is: 'free' })
    await held.first
    expect(store.mcpServerRequestsWaiting()).toHaveLength(1)
    expect(store.events('owner').map((row) => row.event.type)).toEqual(['mcp_server_requested'])
  })

  it('uses the name registered before its queued turn and returns the final superseded entry', async () => {
    const held = aBlockedOrder()
    const result = held.order.accept(() => takeDown(), () => undefined)
    try { store.registerExternalMcpServer({ name: 'fictional-notes', url: 'http://localhost:8766/mcp', reach: 'everyone' }) }
    finally { held.release() }
    expect(await result).toMatchObject({
      is: 'settled', as: 'superseded', entry: { event: { ending: 'superseded', by: PERSON } },
    })
    await held.first
    expect(store.mcpServerRequestsWaiting()).toEqual([])
  })

  it('returns current gone/never-made facts without a second host-side native read', async () => {
    await commands.recordMcpSettlement({ waiting, ending: 'refused', by: PERSON, said: {}, asker: READY })
    expect(await takeDown()).toEqual({ is: 'gone', wasMade: true })
    expect(await commands.takeDownMcpRequest({ requestId: 'msreq_never_made', asker: READY }))
      .toEqual({ is: 'gone', wasMade: false })
    expect(store.events('owner')).toHaveLength(2)
  })

  it('keeps the name-free result ahead of starting, and writes nothing for a starting registered asker', async () => {
    expect(await commands.takeDownMcpRequest({ requestId: waiting.requested.requestId, asker: { is: 'starting' } }))
      .toEqual({ is: 'free' })
    store.registerExternalMcpServer({ name: 'fictional-notes', url: 'http://localhost:8766/mcp', reach: 'everyone' })
    expect(await commands.takeDownMcpRequest({ requestId: waiting.requested.requestId, asker: { is: 'starting' } }))
      .toEqual({ is: 'starting' })
    expect(store.events('owner')).toHaveLength(1)
  })

  it('finishes both negative approval cuts before a later admitted mutation can run', async () => {
    const collision = store.registerExternalMcpServer({ name: 'other-notes', url: waiting.requested.url, reach: 'everyone' })!
    const cuts = vi.spyOn(store, 'atomically')
    const held = aBlockedOrder()
    const approval = held.order.accept(() => approve(), () => undefined)
    const later = held.order.accept(async () => {
      expect(store.mcpServerRequestsWaiting()).toEqual([])
      expect(store.events('owner').at(-1)?.event).toMatchObject({
        ending: 'could-not-register', why: expect.stringContaining('other-notes'),
      })
      store.removeExternalMcpServer(collision.id)
      store.registerExternalMcpServer({ name: 'fictional-notes', url: 'http://localhost:8767/mcp', reach: 'everyone' })
    }, () => undefined)
    held.release()
    expect(await approval).toMatchObject({ is: 'settled', as: 'could-not-register' })
    await later
    await held.first
    expect(cuts).toHaveBeenCalledTimes(2)
    expect(store.events('owner').filter((row) => row.event.type === 'mcp_server_request_settled')).toHaveLength(1)
  })

  it('rechecks name supersession in the second original transaction without adding an await', async () => {
    store.registerExternalMcpServer({ name: 'other-notes', url: waiting.requested.url, reach: 'everyone' })
    const original = store.externalMcpServers.bind(store)
    let reads = 0
    const cuts = vi.spyOn(store, 'atomically')
    vi.spyOn(store, 'externalMcpServers').mockImplementation(() => {
      if (++reads === 2)
        store.registerExternalMcpServer({ name: 'fictional-notes', url: 'http://localhost:8766/mcp', reach: 'everyone' })
      return original()
    })
    const result = await approve()
    expect(result).toMatchObject({ is: 'settled', as: 'superseded', entry: { event: { by: PERSON } } })
    if (result.is !== 'settled') throw new Error('fictional negative decision did not settle')
    expect(result.entry.event).not.toHaveProperty('why')
    expect(cuts).toHaveBeenCalledTimes(2)
    expect(reads).toBe(2)
  })

  it('retains the exact second-cut error and leaves the request open without retrying its first cut', async () => {
    store.registerExternalMcpServer({ name: 'other-notes', url: waiting.requested.url, reach: 'everyone' })
    const cause = Object.assign(new Error('fictional negative ending failure'), { code: 'SQLITE_IOERR' })
    const append = vi.spyOn(store, 'append').mockImplementationOnce(() => { throw cause })
    const cuts = vi.spyOn(store, 'atomically')
    await expect(approve()).rejects.toBe(cause)
    expect(cuts).toHaveBeenCalledTimes(2)
    expect(append).toHaveBeenCalledTimes(1)
    expect(store.mcpServerRequestsWaiting()).toHaveLength(1)
    expect(store.events('owner')).toHaveLength(1)
    expect(store.externalMcpServers().map((row) => row.name)).toEqual(['other-notes'])
    expect(await approve()).toMatchObject({ is: 'settled', as: 'could-not-register' })
  })

  it('keeps a negative decision committed when its recorded-window projection fails', async () => {
    store.registerExternalMcpServer({ name: 'other-notes', url: waiting.requested.url, reach: 'everyone' })
    const cause = new Error('fictional negative projection failure')
    vi.spyOn(store, 'recordedOne').mockImplementation(() => { throw cause })
    const result = await commands.recordMcpApproval({ waiting, offered: [], by: PERSON, asker: READY,
      recordedWindows: [{ conversation: 'owner', mapPresent: true, anySinkAlive: true }],
    })
    expect(result).toMatchObject({ is: 'settled', as: 'could-not-register',
      entry: { recordedWindow: { is: 'failed', cause } },
    })
    expect(store.mcpServerRequestsWaiting()).toEqual([])
  })

  it('keeps conditional take-down committed on projection failure and rolls it back on append failure', async () => {
    store.registerExternalMcpServer({ name: 'fictional-notes', url: 'http://localhost:8766/mcp', reach: 'everyone' })
    const appendCause = new Error('fictional take-down append failure')
    vi.spyOn(store, 'append').mockImplementationOnce(() => { throw appendCause })
    await expect(takeDown()).rejects.toBe(appendCause)
    expect(store.mcpServerRequestsWaiting()).toHaveLength(1)
    const projectionCause = new Error('fictional take-down projection failure')
    vi.spyOn(store, 'recordedOne').mockImplementation(() => { throw projectionCause })
    expect(await commands.takeDownMcpRequest({ requestId: waiting.requested.requestId, asker: READY,
      recordedWindows: [{ conversation: 'owner', mapPresent: true, anySinkAlive: false }],
    })).toMatchObject({ is: 'settled', as: 'superseded',
      entry: { recordedWindow: { is: 'failed', cause: projectionCause } },
    })
    expect(store.mcpServerRequestsWaiting()).toEqual([])
  })
})
