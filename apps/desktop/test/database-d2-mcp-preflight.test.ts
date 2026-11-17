import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { createSqliteMcpDecisionCommands } from '../src/main/database/sqlite/work/mcp-decisions'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('MCP preflight reads the original waiting-then-null-only-attribution facts', () => {
  let database: AppDatabase
  let store: SessionStore
  let commands: ReturnType<typeof createSqliteMcpDecisionCommands>
  const now = vi.fn(() => 20)

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, now)
    store.create({ id: 'owner', provider: 'claude', cwd: '/fictional', approvalMode: 'ask', profileId: 'owner' })
    store.append('owner', 0, {
      type: 'mcp_server_requested', requestId: 'msreq_preflight', name: 'fictional-notes',
      url: 'http://localhost:8765/mcp', reaches: 'Read fictional notes.',
      whoGetsIt: 'everyone', requestedBy: 'owner',
    }, 1)
    commands = createSqliteMcpDecisionCommands(store, now)
    now.mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  it('returns the actual waiting row without attribution, registry, transaction or clock work', async () => {
    const waiting = store.mcpServerRequestsWaiting()[0]!
    const wasMade = vi.spyOn(store, 'mcpServerRequestWasMade')
    const registry = vi.spyOn(store, 'externalMcpServers')
    const transaction = vi.spyOn(store, 'atomically')
    expect(await commands.mcpServerRequest('msreq_preflight')).toEqual({ is: 'waiting', waiting })
    expect(wasMade).not.toHaveBeenCalled()
    expect(registry).not.toHaveBeenCalled()
    expect(transaction).not.toHaveBeenCalled()
    expect(now).not.toHaveBeenCalled()
    expect(store.events('owner')).toHaveLength(1)
  })

  it.each([true, false])('distinguishes a gone request that was made=%s', async (wasMade) => {
    if (wasMade) store.append('owner', 1, {
      type: 'mcp_server_request_settled', requestId: 'msreq_preflight', ending: 'refused',
    }, 2)
    const requestId = wasMade ? 'msreq_preflight' : 'msreq_never_made'
    expect(await commands.mcpServerRequest(requestId)).toEqual({ is: 'gone', wasMade })
    expect(store.events('owner')).toHaveLength(wasMade ? 2 : 1)
    expect(now).not.toHaveBeenCalled()
  })

  it('reads attribution only after the original waiting-list/find answers absent', async () => {
    const trace: string[] = []
    const waiting = store.mcpServerRequestsWaiting.bind(store)
    const made = store.mcpServerRequestWasMade.bind(store)
    vi.spyOn(store, 'mcpServerRequestsWaiting').mockImplementation(() => {
      trace.push('waiting')
      return waiting()
    })
    vi.spyOn(store, 'mcpServerRequestWasMade').mockImplementation((id) => {
      trace.push(`was-made:${id}`)
      return made(id)
    })
    expect(await commands.mcpServerRequest('msreq_never_made')).toEqual({ is: 'gone', wasMade: false })
    expect(trace).toEqual(['waiting', 'was-made:msreq_never_made'])
  })

  it('rejects the identical waiting-read cause before attribution and permits the next lookup', async () => {
    const cause = new Error('fictional preflight waiting read failure')
    vi.spyOn(store, 'mcpServerRequestsWaiting').mockImplementationOnce(() => { throw cause })
    const wasMade = vi.spyOn(store, 'mcpServerRequestWasMade')
    await expect(commands.mcpServerRequest('msreq_preflight')).rejects.toBe(cause)
    expect(wasMade).not.toHaveBeenCalled()
    expect(now).not.toHaveBeenCalled()
    expect(await commands.mcpServerRequest('msreq_preflight')).toMatchObject({
      is: 'waiting', waiting: { requested: { requestId: 'msreq_preflight' } },
    })
    expect(store.events('owner')).toHaveLength(1)
  })

  it('retains the original absent-branch attribution failure and later independent attempt', async () => {
    const cause = new Error('fictional preflight attribution failure')
    const waiting = vi.spyOn(store, 'mcpServerRequestsWaiting')
    vi.spyOn(store, 'mcpServerRequestWasMade').mockImplementationOnce(() => { throw cause })
    await expect(commands.mcpServerRequest('msreq_never_made')).rejects.toBe(cause)
    expect(waiting).toHaveBeenCalledTimes(1)
    expect(now).not.toHaveBeenCalled()
    expect(await commands.mcpServerRequest('msreq_never_made')).toEqual({ is: 'gone', wasMade: false })
    expect(waiting).toHaveBeenCalledTimes(2)
    expect(store.events('owner')).toHaveLength(1)
  })

  it('reads current status after the existing native settlement rather than retaining a prior row', async () => {
    const first = await commands.mcpServerRequest('msreq_preflight')
    if (first.is !== 'waiting') throw new Error('expected fictional waiting row')
    expect(await commands.recordMcpSettlement({
      waiting: first.waiting, ending: 'refused', by: { who: 'a-person' }, said: {},
      asker: { is: 'ready', minimumOrdinal: 1 },
    })).toMatchObject({ is: 'settled', as: 'refused' })
    expect(await commands.mcpServerRequest('msreq_preflight')).toEqual({ is: 'gone', wasMade: true })
    expect(store.events('owner').map(({ event }) => event.type))
      .toEqual(['mcp_server_requested', 'mcp_server_request_settled'])
  })
})
