import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { createSqliteWorkCommands } from '../src/main/database/sqlite/work'
import type { OrdinaryWorkChangeEvent, RecordOrdinaryWorkChangeInput } from '../src/main/database/work'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const states = ['live', 'stopped'] as const

describe('ordinary work changes expose each original native cut before publication', () => {
  let database: AppDatabase
  let store: SessionStore
  let piece: string

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    store.create({ id: 'owner', provider: 'claude', profileId: 'owner', cwd: '/fictional', approvalMode: 'ask' })
    piece = store.rootOf('owner')!.piece
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  function input(state: 'live' | 'stopped', minimumOrdinal = 7): RecordOrdinaryWorkChangeInput {
    return { owner: { conversation: 'owner', minimumOrdinal, state },
      event: { type: 'work_retitled', piece, title: 'A fictional title', by: 'giver' },
    }
  }

  it.each(states)('writes each existing ordinary event with the original %s transaction/clock boundary', async (state) => {
    const events: OrdinaryWorkChangeEvent[] = [
      { type: 'work_retitled', piece, title: 'A fictional title', by: 'giver' },
      { type: 'work_status_set', piece, line: 'A fictional status', by: 'giver' },
      { type: 'work_rebriefed', piece, brief: 'A fictional brief', by: 'giver' },
    ]
    const cuts = vi.spyOn(store, 'atomically')
    const realOrdinal = store.nextOrdinal.bind(store)
    vi.spyOn(store, 'nextOrdinal').mockImplementation((id) => {
      expect(database.inTransaction).toBe(true)
      return realOrdinal(id)
    })
    const realAppend = store.append.bind(store)
    vi.spyOn(store, 'append').mockImplementation((...args) => {
      expect(database.inTransaction).toBe(true)
      return realAppend(...args)
    })
    let time = 20
    const now = vi.fn(() => { expect(database.inTransaction).toBe(state === 'stopped'); return time++ })
    const commands = createSqliteWorkCommands(store, now)
    let nextOrdinal = 7
    for (const [index, event] of events.entries()) {
      const result = await commands.recordOrdinaryWorkChange({ ...input(state, nextOrdinal), event })
      expect(result).toEqual({ is: 'written', nextOrdinal: state === 'live' ? index + 8 : 7,
        entry: { sessionId: 'owner', ordinal: state === 'live' ? index + 7 : index, at: index + 20, event },
      })
      nextOrdinal = result.nextOrdinal
    }
    expect(cuts).toHaveBeenCalledTimes(state === 'live' ? 6 : 3)
    expect(now).toHaveBeenCalledTimes(3)
    expect(store.events('owner').map((row) => row.event.type)).toEqual(events.map((event) => event.type))
  })

  it.each(states)('returns an exact %s ordinal failure with no clock or append and allows a later attempt', async (state) => {
    const cause = new Error('fictional ordinary ordinal failure')
    vi.spyOn(store, 'nextOrdinal').mockImplementationOnce(() => { throw cause })
    const append = vi.spyOn(store, 'append')
    const now = vi.fn(() => 20)
    const commands = createSqliteWorkCommands(store, now)
    const result = await commands.recordOrdinaryWorkChange(input(state))
    expect(result).toEqual({ is: 'failed', cause, boundary: 'record', nextOrdinal: 7 })
    if (result.is !== 'failed') throw new Error('the ordinal failure was not returned')
    expect(result.cause).toBe(cause)
    expect(now).not.toHaveBeenCalled()
    expect(append).not.toHaveBeenCalled()
    expect(store.events('owner')).toEqual([])
    const next = await commands.recordOrdinaryWorkChange(input(state, result.nextOrdinal))
    expect(next).toMatchObject({ is: 'written', entry: { ordinal: state === 'live' ? 7 : 0, at: 20 } })
  })

  it.each(states)('returns the %s clock boundary and reserved ordinal even when no append can run', async (state) => {
    const cause = new Error('fictional ordinary clock failure')
    const append = vi.spyOn(store, 'append')
    const cuts = vi.spyOn(store, 'atomically')
    const now = vi.fn(() => { expect(database.inTransaction).toBe(state === 'stopped'); return 21 })
      .mockImplementationOnce(() => { expect(database.inTransaction).toBe(state === 'stopped'); throw cause })
    const commands = createSqliteWorkCommands(store, now)
    const result = await commands.recordOrdinaryWorkChange(input(state))
    expect(result).toEqual({ is: 'failed', cause, boundary: state === 'live' ? 'operation' : 'record',
      nextOrdinal: state === 'live' ? 8 : 7,
    })
    if (result.is !== 'failed') throw new Error('the clock failure was not returned')
    expect(result.cause).toBe(cause)
    expect(cuts).toHaveBeenCalledTimes(1)
    expect(append).not.toHaveBeenCalled()
    expect(store.events('owner')).toEqual([])
    const next = await commands.recordOrdinaryWorkChange(input(state, result.nextOrdinal))
    expect(next).toMatchObject({ is: 'written', entry: { ordinal: state === 'live' ? 8 : 0, at: 21 } })
    expect(now).toHaveBeenCalledTimes(2)
  })

  it.each(states)('retains the exact %s append cause and its ordinal facts without latching the next change', async (state) => {
    const cause = new Error('fictional ordinary append failure')
    vi.spyOn(store, 'append').mockImplementationOnce(() => { throw cause })
    const cuts = vi.spyOn(store, 'atomically')
    const now = vi.fn(() => 20)
    const commands = createSqliteWorkCommands(store, now)
    const result = await commands.recordOrdinaryWorkChange(input(state))
    expect(result).toEqual({ is: 'failed', cause, boundary: 'record', nextOrdinal: state === 'live' ? 8 : 7 })
    if (result.is !== 'failed') throw new Error('the append failure was not returned')
    expect(result.cause).toBe(cause)
    expect(cuts).toHaveBeenCalledTimes(state === 'live' ? 2 : 1)
    expect(now).toHaveBeenCalledTimes(1)
    expect(store.events('owner')).toEqual([])
    const next = await commands.recordOrdinaryWorkChange(input(state, result.nextOrdinal))
    expect(next).toMatchObject({ is: 'written', entry: { ordinal: state === 'live' ? 8 : 0 } })
    expect(now).toHaveBeenCalledTimes(2)
  })

  it.each(states)('retains actual %s SQL rollback/classification and a fresh independent attempt', async (state) => {
    database.exec(`CREATE TRIGGER fictional_ordinary_change_failure BEFORE INSERT ON events
      WHEN NEW.type = 'work_retitled'
      BEGIN SELECT RAISE(ABORT, 'fictional ordinary change failure'); END`)
    const commands = createSqliteWorkCommands(store, () => 20)
    const result = await commands.recordOrdinaryWorkChange(input(state))
    expect(result).toMatchObject({ is: 'failed', boundary: 'record', nextOrdinal: state === 'live' ? 8 : 7,
      cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' },
    })
    expect(store.events('owner')).toEqual([])
    database.exec('DROP TRIGGER fictional_ordinary_change_failure')
    expect(await commands.recordOrdinaryWorkChange(input(state, result.nextOrdinal)))
      .toMatchObject({ is: 'written', entry: { ordinal: state === 'live' ? 8 : 0 } })
    expect(store.events('owner')).toHaveLength(1)
  })
})
