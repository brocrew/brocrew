import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { createSqliteWorkCommands } from '../src/main/database/sqlite/work'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('a stopped replacement row retains its original native cut', () => {
  let database: AppDatabase
  let store: SessionStore

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    for (const id of ['old', 'new']) {
      store.create({
        id,
        provider: 'claude',
        profileId: 'fictional',
        cwd: '/fictional',
        approvalMode: 'ask',
      })
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  it('commits the native next ordinal and clock in one transaction before returning the row', async () => {
    store.append('old', 3, { type: 'assistant_message', text: 'Earlier fictional text.' }, 10)
    const cuts = vi.spyOn(store, 'atomically')
    const nativeOrdinal = store.nextOrdinal.bind(store)
    vi.spyOn(store, 'nextOrdinal').mockImplementation((id) => {
      expect(database.inTransaction).toBe(true)
      return nativeOrdinal(id)
    })
    const now = vi.fn(() => {
      expect(database.inTransaction).toBe(true)
      return 42
    })
    const result = await createSqliteWorkCommands(store, now).recordConversationReplacement({
      conversation: 'old', replacement: 'new',
    })
    expect(result).toEqual({
      is: 'written',
      entry: {
        sessionId: 'old', ordinal: 4, at: 42,
        event: { type: 'replaced_by', sessionId: 'new' },
      },
    })
    expect(cuts).toHaveBeenCalledTimes(1)
    expect(now).toHaveBeenCalledOnce()
    expect(store.events('old').at(-1)).toMatchObject({
      ordinal: 4, at: 42, event: { type: 'replaced_by', sessionId: 'new' },
    })
    expect(store.workerInItsPlace('old')).toBe('new')
  })

  it.each(['ordinal', 'clock'] as const)('retains a %s failure without later native work and permits an independent attempt', async (stage) => {
    const cause = { reason: `fictional ${stage} failure` }
    const now = vi.fn(() => {
      expect(database.inTransaction).toBe(true)
      return 44
    })
    const nativeOrdinal = store.nextOrdinal.bind(store)
    if (stage === 'ordinal') {
      vi.spyOn(store, 'nextOrdinal').mockImplementationOnce(() => { throw cause })
        .mockImplementation(nativeOrdinal)
    } else {
      now.mockImplementationOnce(() => {
        expect(database.inTransaction).toBe(true)
        throw cause
      })
    }
    const append = vi.spyOn(store, 'append')
    const commands = createSqliteWorkCommands(store, now)
    const result = await commands.recordConversationReplacement({ conversation: 'old', replacement: 'new' })
    expect(result).toEqual({ is: 'failed', cause })
    if (result.is !== 'failed') throw new Error('the original failure was not returned')
    expect(result.cause).toBe(cause)
    expect(now).toHaveBeenCalledTimes(stage === 'ordinal' ? 0 : 1)
    expect(append).not.toHaveBeenCalled()
    expect(store.events('old')).toEqual([])
    expect(store.workerInItsPlace('old')).toBe('old')
    expect(await commands.recordConversationReplacement({ conversation: 'old', replacement: 'new' }))
      .toMatchObject({ is: 'written', entry: { ordinal: 0, at: 44 } })
    expect(store.workerInItsPlace('old')).toBe('new')
  })

  it('retains the actual SQL cause and rolls back the replacement proof before a later attempt', async () => {
    database.exec(`CREATE TRIGGER fictional_replacement_failure BEFORE INSERT ON events
      WHEN NEW.type = 'replaced_by'
      BEGIN SELECT RAISE(ABORT, 'fictional replacement failure'); END`)
    let nativeCause: unknown
    const nativeAppend = store.append.bind(store)
    vi.spyOn(store, 'append').mockImplementation((...args) => {
      try {
        return nativeAppend(...args)
      } catch (cause) {
        nativeCause = cause
        throw cause
      }
    })
    let at = 50
    const now = vi.fn(() => {
      expect(database.inTransaction).toBe(true)
      return at++
    })
    const commands = createSqliteWorkCommands(store, now)
    const result = await commands.recordConversationReplacement({ conversation: 'old', replacement: 'new' })
    expect(result.is).toBe('failed')
    if (result.is !== 'failed') throw new Error('the SQL failure was not returned')
    expect(result.cause).toBe(nativeCause)
    expect(result.cause).toMatchObject({ message: 'fictional replacement failure' })
    expect(store.events('old')).toEqual([])
    expect(store.workerInItsPlace('old')).toBe('old')
    database.exec('DROP TRIGGER fictional_replacement_failure')
    expect(await commands.recordConversationReplacement({ conversation: 'old', replacement: 'new' }))
      .toMatchObject({ is: 'written', entry: { ordinal: 0, at: 51 } })
    expect(store.workerInItsPlace('old')).toBe('new')
    expect(now).toHaveBeenCalledTimes(2)
  })
})
