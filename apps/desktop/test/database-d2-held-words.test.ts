import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { createSqliteWorkCommands } from '../src/main/database/sqlite/work'
import type { RecordHeldWordsInput } from '../src/main/database/work'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const states = ['live', 'stopped'] as const

describe('held words reuse the original ordinary write cuts', () => {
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

  function input(state: 'live' | 'stopped', messageId: string, minimumOrdinal = 7): RecordHeldWordsInput {
    return {
      owner: { conversation: 'owner', state, minimumOrdinal },
      event: { type: 'message_queued', messageId, kind: 'notice', text: `Fictional ${messageId}`,
        ...(state === 'stopped' ? { forItsNextStart: true as const } : {}),
      },
    }
  }

  it.each(states)('keeps original %s authorship through the held row and its reading', async (state) => {
    const commands = createSqliteWorkCommands(store, () => 20)
    for (const authorship of [
      { humanInitiated: true as const },
      { attribution: 'app_authored' as const, appNotice: 'a-scheduled-job-that-will-not-run' as const },
    ]) {
      const messageId = authorship.humanInitiated === true ? 'person' : 'app'
      const original = input(state, messageId)
      const event = { ...original.event, ...authorship }
      const result = await commands.recordHeldWords({ ...original, event })
      expect(result).toMatchObject({ is: 'written', entry: { event } })
      expect(store.events('owner').at(-1)?.event).toEqual(event)
      expect(store.messagesWaitingIn('owner').find((row) => row.messageId === messageId)?.authorship)
        .toEqual(authorship)
    }
  })

  it.each(states)('persists the exact %s queued payload at its existing ordinal/clock boundary', async (state) => {
    const cuts = vi.spyOn(store, 'atomically')
    const next = store.nextOrdinal.bind(store)
    vi.spyOn(store, 'nextOrdinal').mockImplementation((id) => {
      expect(database.inTransaction).toBe(true)
      return next(id)
    })
    const append = store.append.bind(store)
    vi.spyOn(store, 'append').mockImplementation((...args) => {
      expect(database.inTransaction).toBe(true)
      return append(...args)
    })
    const now = vi.fn(() => { expect(database.inTransaction).toBe(state === 'stopped'); return 20 })
    const commands = createSqliteWorkCommands(store, now)
    const said = input(state, 'fictional-held')
    expect(await commands.recordHeldWords(said)).toEqual({
      is: 'written', nextOrdinal: state === 'live' ? 8 : 7,
      entry: { sessionId: 'owner', ordinal: state === 'live' ? 7 : 0, at: 20, event: said.event },
    })
    expect(store.events('owner').map(({ event }) => event)).toEqual([said.event])
    expect(cuts).toHaveBeenCalledTimes(state === 'live' ? 2 : 1)
    expect(now).toHaveBeenCalledTimes(1)
  })

  it.each(states)('retains each %s failure cause/counter and a fresh later message attempt', async (state) => {
    const ordinal = vi.spyOn(store, 'nextOrdinal')
    const append = vi.spyOn(store, 'append')
    const now = vi.fn(() => { expect(database.inTransaction).toBe(state === 'stopped'); return 20 })
    const commands = createSqliteWorkCommands(store, now)
    let minimum = 7
    const persisted: string[] = []
    for (const phase of ['ordinal', 'clock', 'append'] as const) {
      const cause = new Error(`fictional held ${phase} failure`)
      append.mockClear()
      now.mockClear()
      if (phase === 'ordinal') ordinal.mockImplementationOnce(() => { throw cause })
      else if (phase === 'clock') now.mockImplementationOnce(() => {
        expect(database.inTransaction).toBe(state === 'stopped')
        throw cause
      })
      else append.mockImplementationOnce(() => { throw cause })
      const failed = await commands.recordHeldWords(input(state, `failed-${phase}`, minimum))
      const afterFailure = state === 'live' && phase !== 'ordinal' ? minimum + 1 : minimum
      expect(failed).toEqual({ is: 'failed', cause, nextOrdinal: afterFailure,
        boundary: phase === 'clock' && state === 'live' ? 'operation' : 'record',
      })
      if (failed.is !== 'failed') throw new Error('expected fictional held failure')
      expect(failed.cause).toBe(cause)
      expect(now).toHaveBeenCalledTimes(phase === 'ordinal' ? 0 : 1)
      expect(append).toHaveBeenCalledTimes(phase === 'append' ? 1 : 0)
      expect(store.events('owner')).toHaveLength(persisted.length)
      const written = await commands.recordHeldWords(input(state, `next-${phase}`, failed.nextOrdinal))
      expect(written).toMatchObject({ is: 'written', entry: {
        ordinal: state === 'live' ? afterFailure : persisted.length,
        event: { messageId: `next-${phase}` },
      } })
      minimum = written.nextOrdinal
      persisted.push(`next-${phase}`)
    }
    expect(store.events('owner').map(({ event }) => event.type === 'message_queued' ? event.messageId : null))
      .toEqual(persisted)
  })

  it.each(states)('keeps actual %s append rollback and native classification without latching', async (state) => {
    database.exec(`CREATE TRIGGER fictional_held_failure BEFORE INSERT ON events
      WHEN NEW.type = 'message_queued'
      BEGIN SELECT RAISE(ABORT, 'fictional held failure'); END`)
    const commands = createSqliteWorkCommands(store, () => 20)
    const failed = await commands.recordHeldWords(input(state, 'failed-sql'))
    expect(failed).toMatchObject({ is: 'failed', boundary: 'record',
      nextOrdinal: state === 'live' ? 8 : 7, cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' },
    })
    expect(store.events('owner')).toEqual([])
    database.exec('DROP TRIGGER fictional_held_failure')
    expect(await commands.recordHeldWords(input(state, 'next-sql', failed.nextOrdinal)))
      .toMatchObject({ is: 'written', entry: { ordinal: state === 'live' ? 8 : 0 } })
    expect(store.events('owner')).toHaveLength(1)
  })
})
