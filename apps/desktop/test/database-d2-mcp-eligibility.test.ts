import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { createSqliteMcpDecisionCommands } from '../src/main/database/sqlite/work/mcp-decisions'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('MCP approval eligibility retains the conditional profile/server read', () => {
  let database: AppDatabase
  let store: SessionStore
  let commands: ReturnType<typeof createSqliteMcpDecisionCommands>
  const now = vi.fn(() => 20)

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    store.create({ id: 'owner', provider: 'claude', profileId: 'owner-profile', cwd: '/fictional', approvalMode: 'ask' })
    store.adopt({ id: 'no-profile', provider: 'claude', sessionId: 'fictional-profileless',
      profileId: null, cwd: '/fictional', createdAt: 1, updatedAt: 1 })
    store.registerExternalMcpServer({ name: 'fictional-notes', url: 'http://localhost:8765/mcp', reach: 'everyone' })
    commands = createSqliteMcpDecisionCommands(store, now)
    now.mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  it.each(['missing', 'no-profile'])('answers false for %s without a server, transaction or clock read', async (asker) => {
    const servers = vi.spyOn(store, 'externalMcpServersFor')
    const transaction = vi.spyOn(store, 'atomically')
    expect(await commands.mcpAskerReceivesServer(asker, 'fictional-notes')).toBe(false)
    expect(servers).not.toHaveBeenCalled()
    expect(transaction).not.toHaveBeenCalled()
    expect(now).not.toHaveBeenCalled()
  })

  it.each([['fictional-notes', true], ['FICTIONAL-NOTES', false], ['other-server', false]] as const)(
    'keeps exact name comparison for %s after the original profile read', async (name, receives) => {
      const trace: string[] = []
      const recorded = store.recordedOne.bind(store)
      const servers = store.externalMcpServersFor.bind(store)
      vi.spyOn(store, 'recordedOne').mockImplementation((id) => {
        trace.push(`profile:${id}`)
        return recorded(id)
      })
      vi.spyOn(store, 'externalMcpServersFor').mockImplementation((profile) => {
        trace.push(`servers:${profile}`)
        return servers(profile)
      })
      expect(await commands.mcpAskerReceivesServer('owner', name)).toBe(receives)
      expect(trace).toEqual(['profile:owner', 'servers:owner-profile'])
      expect(now).not.toHaveBeenCalled()
    },
  )

  it('rejects the identical profile cause before the server read and permits a later lookup', async () => {
    const cause = new Error('fictional approval profile failure')
    vi.spyOn(store, 'recordedOne').mockImplementationOnce(() => { throw cause })
    const servers = vi.spyOn(store, 'externalMcpServersFor')
    await expect(commands.mcpAskerReceivesServer('owner', 'fictional-notes')).rejects.toBe(cause)
    expect(servers).not.toHaveBeenCalled()
    expect(await commands.mcpAskerReceivesServer('owner', 'fictional-notes')).toBe(true)
  })

  it('rejects the identical server-read cause after profile and gives the next lookup its own read', async () => {
    const cause = new Error('fictional approval server failure')
    const profile = vi.spyOn(store, 'recordedOne')
    vi.spyOn(store, 'externalMcpServersFor').mockImplementationOnce(() => { throw cause })
    await expect(commands.mcpAskerReceivesServer('owner', 'fictional-notes')).rejects.toBe(cause)
    expect(profile).toHaveBeenCalledTimes(1)
    expect(await commands.mcpAskerReceivesServer('owner', 'fictional-notes')).toBe(true)
    expect(profile).toHaveBeenCalledTimes(2)
    expect(now).not.toHaveBeenCalled()
  })
})
