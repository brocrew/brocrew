import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { createSqliteMcpDecisionCommands } from '../src/main/database/sqlite/work/mcp-decisions'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const input = { name: 'fictional-notes', url: 'http://localhost:8765/mcp', reach: 'everyone' as const }

describe('manual MCP registration keeps its original registration and request-read cuts', () => {
  let folder: string
  let database: AppDatabase
  let store: SessionStore
  let commands: ReturnType<typeof createSqliteMcpDecisionCommands>
  let clock: ReturnType<typeof vi.fn<() => number>>

  function open() {
    database = openDatabase(join(folder, 'fixture.sqlite'))
    applyMigrations(database, migrations)
    store = createSessionStore(database, clock)
    commands = createSqliteMcpDecisionCommands(store, clock)
  }

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'manual-mcp-registration-'))
    clock = vi.fn(() => 20)
    open()
    store.create({ id: 'owner', provider: 'claude', cwd: '/fictional', approvalMode: 'ask', profileId: 'owner' })
    store.append('owner', 0, {
      type: 'mcp_server_requested', requestId: 'msreq_manual', name: input.name,
      url: input.url, reaches: 'Read fictional notes.', whoGetsIt: 'everyone', requestedBy: 'owner',
    }, 1)
    clock.mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
    rmSync(folder, { recursive: true, force: true })
  })

  it('returns the registered row and the unmodified waiting rows without settling any request', async () => {
    const waiting = store.mcpServerRequestsWaiting()
    const result = await commands.registerManualMcpServer(input)
    expect(result).toEqual({
      row: { id: expect.any(String), ...input, registeredAt: 20 },
      waiting: { is: 'ready', requests: waiting },
    })
    expect(clock).toHaveBeenCalledTimes(1)
    expect(store.events('owner').map(({ event }) => event.type)).toEqual(['mcp_server_requested'])
    database.close()
    open()
    expect(store.externalMcpServers()).toEqual([result.row])
    expect(store.mcpServerRequestsWaiting()).toEqual(waiting)
  })

  it('reads waiting requests after registration and adds no enclosing store transaction', async () => {
    const read = store.mcpServerRequestsWaiting.bind(store)
    const trace: string[] = []
    vi.spyOn(store, 'mcpServerRequestsWaiting').mockImplementation(() => {
      expect(store.externalMcpServers()).toMatchObject([{ name: input.name }])
      trace.push('waiting')
      return read()
    })
    const register = store.registerExternalMcpServer.bind(store)
    vi.spyOn(store, 'registerExternalMcpServer').mockImplementation((said) => {
      trace.push('register')
      return register(said)
    })
    const transaction = vi.spyOn(store, 'atomically')
    await commands.registerManualMcpServer(input)
    expect(trace).toEqual(['register', 'waiting'])
    expect(transaction).not.toHaveBeenCalled()
  })

  it('keeps the original collision null and skips the waiting read', async () => {
    store.registerExternalMcpServer(input)
    const read = vi.spyOn(store, 'mcpServerRequestsWaiting')
    expect(await commands.registerManualMcpServer({ ...input, url: 'http://localhost:8766/mcp' }))
      .toEqual({ row: null })
    expect(read).not.toHaveBeenCalled()
    expect(store.externalMcpServers()).toMatchObject([{ url: input.url }])
  })

  it('rejects the identical registration failure before reading waiting requests', async () => {
    const cause = new Error('fictional registration failure')
    vi.spyOn(store, 'registerExternalMcpServer').mockImplementationOnce(() => { throw cause })
    const read = vi.spyOn(store, 'mcpServerRequestsWaiting')
    await expect(commands.registerManualMcpServer(input)).rejects.toBe(cause)
    expect(read).not.toHaveBeenCalled()
    expect(clock).not.toHaveBeenCalled()
    expect(store.externalMcpServers()).toEqual([])
    expect((await commands.registerManualMcpServer(input)).row).not.toBeNull()
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('keeps native registration failure raw and permits the next independent insert', async () => {
    database.exec(`CREATE TRIGGER fictional_registration_failure BEFORE INSERT ON external_mcp_server
      BEGIN SELECT RAISE(ABORT, 'fictional registration failure'); END`)
    const read = vi.spyOn(store, 'mcpServerRequestsWaiting')
    await expect(commands.registerManualMcpServer(input)).rejects.toMatchObject({
      code: 'SQLITE_CONSTRAINT_TRIGGER', message: 'fictional registration failure',
    })
    expect(read).not.toHaveBeenCalled()
    expect(store.externalMcpServers()).toEqual([])
    expect(store.events('owner')).toHaveLength(1)
    database.exec('DROP TRIGGER fictional_registration_failure')
    expect((await commands.registerManualMcpServer(input)).row).not.toBeNull()
    expect(store.mcpServerRequestsWaiting()).toHaveLength(1)
  })

  it('keeps a registration clock failure before the insert and waiting read', async () => {
    const cause = new Error('fictional registration clock failure')
    const now = vi.fn(() => 42)
    store = createSessionStore(database, now)
    commands = createSqliteMcpDecisionCommands(store, now)
    now.mockImplementationOnce(() => { throw cause })
    const read = vi.spyOn(store, 'mcpServerRequestsWaiting')
    await expect(commands.registerManualMcpServer(input)).rejects.toBe(cause)
    expect(read).not.toHaveBeenCalled()
    expect(store.externalMcpServers()).toEqual([])
    const result = await commands.registerManualMcpServer(input)
    expect(result.row).toMatchObject({ registeredAt: 42 })
    expect(now).toHaveBeenCalledTimes(2)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('retains the registration when waiting selection fails and returns its exact cause', async () => {
    const cause = new Error('fictional waiting read failure')
    vi.spyOn(store, 'mcpServerRequestsWaiting').mockImplementationOnce(() => { throw cause })
    const result = await commands.registerManualMcpServer(input)
    expect(result).toMatchObject({ row: { name: input.name }, waiting: { is: 'failed' } })
    if (result.row === null || result.waiting.is !== 'failed') throw new Error('expected waiting failure')
    expect(result.waiting.cause).toBe(cause)
    database.close()
    open()
    expect(store.externalMcpServers()).toEqual([result.row])
    expect(store.mcpServerRequestsWaiting()).toHaveLength(1)
    expect(store.events('owner')).toHaveLength(1)
    expect(await commands.registerManualMcpServer({ ...input, name: 'another-server' }))
      .toMatchObject({ row: { name: 'another-server' }, waiting: { is: 'ready' } })
  })

  it('leaves starting, ordinal and settlement-clock decisions to the existing take-down command', async () => {
    const result = await commands.registerManualMcpServer(input)
    expect(result.row).not.toBeNull()
    const ordinal = vi.spyOn(store, 'nextOrdinal')
    clock.mockClear()
    expect(await commands.takeDownMcpRequest({ requestId: 'msreq_manual', asker: { is: 'starting' } }))
      .toEqual({ is: 'starting' })
    expect(ordinal).not.toHaveBeenCalled()
    expect(clock).not.toHaveBeenCalled()
    expect(store.events('owner')).toHaveLength(1)
    const settled = await commands.takeDownMcpRequest({
      requestId: 'msreq_manual', asker: { is: 'ready', minimumOrdinal: 7 },
    })
    expect(settled).toMatchObject({ is: 'settled', entry: { ordinal: 7, at: 20 } })
    expect(clock).toHaveBeenCalledTimes(1)
    expect(store.mcpServerRequestsWaiting()).toEqual([])
  })

  it('reads only the folded registered-name fact without a waiting read, transaction or clock', async () => {
    store.registerExternalMcpServer(input)
    const waiting = vi.spyOn(store, 'mcpServerRequestsWaiting').mockImplementation(() => {
      throw new Error('name lookup must not read waiting requests')
    })
    const transaction = vi.spyOn(store, 'atomically')
    clock.mockClear()
    expect(await commands.mcpServerNameIsRegistered('FICTIONAL-NOTES')).toBe(true)
    expect(await commands.mcpServerNameIsRegistered('absent-name')).toBe(false)
    expect(waiting).not.toHaveBeenCalled()
    expect(transaction).not.toHaveBeenCalled()
    expect(clock).not.toHaveBeenCalled()
  })

  it('rejects the identical registry-read cause and gives the next name lookup its own attempt', async () => {
    store.registerExternalMcpServer(input)
    const cause = new Error('fictional registry read failure')
    vi.spyOn(store, 'externalMcpServers').mockImplementationOnce(() => { throw cause })
    const waiting = vi.spyOn(store, 'mcpServerRequestsWaiting')
    await expect(commands.mcpServerNameIsRegistered(input.name)).rejects.toBe(cause)
    expect(waiting).not.toHaveBeenCalled()
    expect(await commands.mcpServerNameIsRegistered(input.name)).toBe(true)
  })

  it('uses the original superseded settlement without another registry or gone-attribution read', async () => {
    const waiting = store.mcpServerRequestsWaiting()[0]!
    await commands.registerManualMcpServer(input)
    const registry = vi.spyOn(store, 'externalMcpServers').mockImplementation(() => {
      throw new Error('immediate manual settlement must not re-read registry')
    })
    const wasMade = vi.spyOn(store, 'mcpServerRequestWasMade')
    const said = { waiting, ending: 'superseded' as const, by: { who: 'a-person' as const },
      said: {}, asker: { is: 'ready' as const, minimumOrdinal: 7 } }
    expect(await commands.recordMcpSettlement(said))
      .toMatchObject({ is: 'settled', entry: { ordinal: 7, at: 20, event: { ending: 'superseded' } } })
    expect(await commands.recordMcpSettlement(said)).toEqual({ is: 'gone' })
    expect(registry).not.toHaveBeenCalled()
    expect(wasMade).not.toHaveBeenCalled()
    expect(store.events('owner')).toHaveLength(2)
  })
})
