import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { createSqliteWorkCommands } from '../src/main/database/sqlite/work'
import type { RecordScheduledWorkInput } from '../src/main/database/work'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const states = ['live', 'stopped'] as const

describe('app schedule rows retain the existing ordinary native cuts', () => {
  let database: AppDatabase
  let store: SessionStore

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    store.create({ id: 'owner', provider: 'claude', profileId: 'owner', cwd: '/fictional', approvalMode: 'ask' })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  function input(state: 'live' | 'stopped', minimumOrdinal = 7): RecordScheduledWorkInput {
    return { owner: { conversation: 'owner', minimumOrdinal, state }, event: {
      type: 'scheduled_work', source: 'app/receipts', dropped: 2,
      jobs: [{ id: 'fictional-job', schedule: '0 9 * * *', recurring: true,
        prompt: 'Check the fictional notes.', nominalAt: 2_000_000,
        ...(state === 'stopped' ? { notStarted: 'no-word-since-a-reset' as const } : {}),
      }],
    } }
  }

  it('keeps live listing and reset marker as separate rows with the same outside-record clock', async () => {
    const cuts = vi.spyOn(store, 'atomically')
    const read = vi.spyOn(store, 'recordedOne')
    const actualOrdinal = store.nextOrdinal.bind(store)
    vi.spyOn(store, 'nextOrdinal').mockImplementation((id) => {
      expect(database.inTransaction).toBe(true)
      return actualOrdinal(id)
    })
    let at = 30
    const now = vi.fn(() => { expect(database.inTransaction).toBe(false); return at++ })
    const commands = createSqliteWorkCommands(store, now)
    const asked = input('live')
    const first = await commands.recordScheduledWork(asked)
    expect(first).toEqual({ is: 'written', nextOrdinal: 8,
      entry: { sessionId: 'owner', ordinal: 7, at: 30, event: asked.event },
    })
    expect(cuts).toHaveBeenCalledTimes(2)
    const reset = await commands.recordScheduledWork({ owner: { ...asked.owner, minimumOrdinal: first.nextOrdinal },
      event: { type: 'scheduled_work', source: 'app/receipts', reset: true },
    })
    expect(reset).toMatchObject({ is: 'written', nextOrdinal: 9, entry: { ordinal: 8, at: 31,
      event: { type: 'scheduled_work', source: 'app/receipts', reset: true },
    } })
    if (reset.is !== 'written') throw new Error('the reset row was not written')
    expect(reset.entry.event).not.toHaveProperty('jobs')
    expect(cuts).toHaveBeenCalledTimes(4)
    expect(now).toHaveBeenCalledTimes(2)
    expect(read).not.toHaveBeenCalled()
    expect(store.events('owner').map((row) => row.event)).toEqual([asked.event, reset.entry.event])
  })

  it('writes the stopped not-started listing at its native ordinal in one transaction', async () => {
    store.append('owner', 3, { type: 'assistant_message', text: 'An earlier fictional row.' }, 10)
    const cuts = vi.spyOn(store, 'atomically')
    const now = vi.fn(() => { expect(database.inTransaction).toBe(true); return 34 })
    const asked = input('stopped', 11)
    const result = await createSqliteWorkCommands(store, now).recordScheduledWork(asked)
    expect(result).toEqual({ is: 'written', nextOrdinal: 11,
      entry: { sessionId: 'owner', ordinal: 4, at: 34, event: asked.event },
    })
    expect(cuts).toHaveBeenCalledTimes(1)
    expect(now).toHaveBeenCalledTimes(1)
    expect(store.events('owner').at(-1)?.event).toEqual(asked.event)
  })

  it.each(states)('returns the original %s ordinal cause without consuming a clock or append', async (state) => {
    const cause = new Error('fictional schedule ordinal failure')
    vi.spyOn(store, 'nextOrdinal').mockImplementationOnce(() => { throw cause })
    const append = vi.spyOn(store, 'append')
    const now = vi.fn(() => 35)
    const commands = createSqliteWorkCommands(store, now)
    const result = await commands.recordScheduledWork(input(state))
    expect(result).toEqual({ is: 'failed', cause, boundary: 'record', nextOrdinal: 7 })
    if (result.is !== 'failed') throw new Error('the ordinal failure was not retained')
    expect(result.cause).toBe(cause)
    expect(now).not.toHaveBeenCalled()
    expect(append).not.toHaveBeenCalled()
    expect(store.events('owner')).toEqual([])
    expect(await commands.recordScheduledWork(input(state, result.nextOrdinal)))
      .toMatchObject({ is: 'written', entry: { ordinal: state === 'live' ? 7 : 0, at: 35 } })
  })

  it.each(states)('retains the %s clock boundary/counter and gives a later attempt its own clock', async (state) => {
    const cause = new Error('fictional schedule clock failure')
    const cuts = vi.spyOn(store, 'atomically')
    const append = vi.spyOn(store, 'append')
    const now = vi.fn(() => { expect(database.inTransaction).toBe(state === 'stopped'); return 36 })
      .mockImplementationOnce(() => { expect(database.inTransaction).toBe(state === 'stopped'); throw cause })
    const commands = createSqliteWorkCommands(store, now)
    const result = await commands.recordScheduledWork(input(state))
    expect(result).toEqual({ is: 'failed', cause, nextOrdinal: state === 'live' ? 8 : 7,
      boundary: state === 'live' ? 'operation' : 'record',
    })
    if (result.is !== 'failed') throw new Error('the clock failure was not retained')
    expect(result.cause).toBe(cause)
    expect(cuts).toHaveBeenCalledTimes(1)
    expect(append).not.toHaveBeenCalled()
    expect(store.events('owner')).toEqual([])
    expect(await commands.recordScheduledWork(input(state, result.nextOrdinal)))
      .toMatchObject({ is: 'written', entry: { ordinal: state === 'live' ? 8 : 0, at: 36 } })
    expect(now).toHaveBeenCalledTimes(2)
  })

  it.each(states)('retains actual %s append error identity, native rollback and a fresh independent attempt', async (state) => {
    database.exec(`CREATE TRIGGER fictional_schedule_row_failure BEFORE INSERT ON events
      WHEN NEW.type = 'scheduled_work'
      BEGIN SELECT RAISE(ABORT, 'fictional schedule row failure'); END`)
    let nativeCause: unknown
    const actualAppend = store.append.bind(store)
    vi.spyOn(store, 'append').mockImplementationOnce((...args) => {
      try { return actualAppend(...args) }
      catch (cause) { nativeCause = cause; throw cause }
    })
    const cuts = vi.spyOn(store, 'atomically')
    let at = 40
    const now = vi.fn(() => ++at)
    const commands = createSqliteWorkCommands(store, now)
    const result = await commands.recordScheduledWork(input(state))
    expect(result).toMatchObject({ is: 'failed', boundary: 'record', nextOrdinal: state === 'live' ? 8 : 7,
      cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' },
    })
    if (result.is !== 'failed') throw new Error('the native append failure was not retained')
    expect(result.cause).toBe(nativeCause)
    expect(cuts).toHaveBeenCalledTimes(state === 'live' ? 2 : 1)
    expect(now).toHaveBeenCalledTimes(1)
    expect(store.events('owner')).toEqual([])
    database.exec('DROP TRIGGER fictional_schedule_row_failure')
    expect(await commands.recordScheduledWork(input(state, result.nextOrdinal)))
      .toMatchObject({ is: 'written', entry: { ordinal: state === 'live' ? 8 : 0, at: 42 } })
    expect(now).toHaveBeenCalledTimes(2)
    expect(store.events('owner')).toHaveLength(1)
  })
})
