import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { createSqliteWorkCommands } from '../src/main/database/sqlite/work'
import type { RecordHeldWordEndingInput } from '../src/main/database/work'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const states = ['live', 'stopped'] as const
const reasons = ['cancelled', 'retracted'] as const
const stages = ['ordinal', 'clock', 'append'] as const

describe('held-word endings retain their ordinary native cuts without a work ending', () => {
  let database: AppDatabase
  let store: SessionStore

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    store.create({ id: 'owner', provider: 'claude', profileId: 'owner', cwd: '/fictional', approvalMode: 'ask' })
    store.append('owner', 0, {
      type: 'message_queued', messageId: 'held-message', kind: 'work', text: 'Fictional held words.',
    }, 10)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  function input(state: 'live' | 'stopped', reason: 'cancelled' | 'retracted' = 'cancelled', minimumOrdinal = 7): RecordHeldWordEndingInput {
    return { owner: { conversation: 'owner', minimumOrdinal, state }, event: {
      type: 'message_unqueued', messageId: 'held-message', reason, text: 'Fictional held words.',
      ...(reason === 'retracted' ? { detail: 'A later fictional fact replaced this notice.' } : {}),
      attachments: [{ path: '/fictional/notes.md', kind: 'file', outsideCwd: false }],
      relayedFrom: 'source', relayedFromProfile: 'source-profile', attribution: 'app_authored',
    } }
  }

  function stillRecordedAsWaiting(): void {
    expect(store.messagesWaitingIn('owner')).toHaveLength(1)
    expect(store.events('owner').map((row) => row.event.type)).toEqual(['message_queued'])
  }

  it.each(states.flatMap((state) => reasons.map((reason) => ({ state, reason }))))(
    'records $state $reason with all original event fields and the original clock/transaction boundary',
    async ({ state, reason }) => {
      const cuts = vi.spyOn(store, 'atomically')
      const read = vi.spyOn(store, 'recordedOne')
      const realOrdinal = store.nextOrdinal.bind(store)
      vi.spyOn(store, 'nextOrdinal').mockImplementation((id) => {
        expect(database.inTransaction).toBe(true)
        return realOrdinal(id)
      })
      const now = vi.fn(() => { expect(database.inTransaction).toBe(state === 'stopped'); return 30 })
      const asked = input(state, reason)
      const result = await createSqliteWorkCommands(store, now).recordHeldWordEnding(asked)
      expect(result).toEqual({ is: 'written', nextOrdinal: state === 'live' ? 8 : 7,
        entry: { sessionId: 'owner', ordinal: state === 'live' ? 7 : 1, at: 30, event: asked.event },
      })
      expect(cuts).toHaveBeenCalledTimes(state === 'live' ? 2 : 1)
      expect(now).toHaveBeenCalledTimes(1)
      expect(read).not.toHaveBeenCalled()
      expect(store.events('owner').at(-1)?.event).toEqual(asked.event)
      expect(store.events('owner').map((row) => row.event.type)).toEqual(['message_queued', 'message_unqueued'])
      expect(store.messagesWaitingIn('owner')).toEqual([])
    },
  )

  it.each(states.flatMap((state) => stages.map((stage) => ({ state, stage }))))(
    'retains $state $stage failure cause/counter/boundary and lets the next ending attempt normally',
    async ({ state, stage }) => {
      const cause = new Error(`fictional held-word ${stage} failure`)
      const cuts = vi.spyOn(store, 'atomically')
      const append = vi.spyOn(store, 'append')
      const now = vi.fn(() => { expect(database.inTransaction).toBe(state === 'stopped'); return 31 })
      if (stage === 'ordinal') vi.spyOn(store, 'nextOrdinal').mockImplementationOnce(() => { throw cause })
      if (stage === 'clock') now.mockImplementationOnce(() => {
        expect(database.inTransaction).toBe(state === 'stopped')
        throw cause
      })
      if (stage === 'append') append.mockImplementationOnce(() => { throw cause })
      const commands = createSqliteWorkCommands(store, now)
      const result = await commands.recordHeldWordEnding(input(state))
      const nextOrdinal = state === 'live' && stage !== 'ordinal' ? 8 : 7
      expect(result).toEqual({ is: 'failed', cause, nextOrdinal,
        boundary: state === 'live' && stage === 'clock' ? 'operation' : 'record',
      })
      if (result.is !== 'failed') throw new Error('the native ending failure was not retained')
      expect(result.cause).toBe(cause)
      expect(cuts).toHaveBeenCalledTimes(state === 'live' && stage === 'append' ? 2 : 1)
      expect(now).toHaveBeenCalledTimes(stage === 'ordinal' ? 0 : 1)
      expect(append).toHaveBeenCalledTimes(stage === 'append' ? 1 : 0)
      stillRecordedAsWaiting()
      const later = await commands.recordHeldWordEnding(input(state, 'retracted', result.nextOrdinal))
      expect(later).toMatchObject({ is: 'written', entry: {
        ordinal: state === 'live' ? nextOrdinal : 1, at: 31, event: { reason: 'retracted' },
      } })
      expect(store.messagesWaitingIn('owner')).toEqual([])
      expect(store.events('owner').filter((row) => row.event.type === 'message_unqueued')).toHaveLength(1)
    },
  )

  it.each(states)('retains actual %s native rollback/classification and a later independent ending', async (state) => {
    database.exec(`CREATE TRIGGER fictional_held_word_ending_failure BEFORE INSERT ON events
      WHEN NEW.type = 'message_unqueued'
      BEGIN SELECT RAISE(ABORT, 'fictional held-word ending failure'); END`)
    let at = 40
    const now = vi.fn(() => ++at)
    const commands = createSqliteWorkCommands(store, now)
    const failed = await commands.recordHeldWordEnding(input(state))
    expect(failed).toMatchObject({ is: 'failed', boundary: 'record',
      nextOrdinal: state === 'live' ? 8 : 7, cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' },
    })
    expect(now).toHaveBeenCalledTimes(1)
    stillRecordedAsWaiting()
    database.exec('DROP TRIGGER fictional_held_word_ending_failure')
    expect(await commands.recordHeldWordEnding(input(state, 'cancelled', failed.nextOrdinal)))
      .toMatchObject({ is: 'written', entry: { ordinal: state === 'live' ? 8 : 1, at: 42 } })
    expect(now).toHaveBeenCalledTimes(2)
    expect(store.events('owner').filter((row) => row.event.type === 'message_unqueued')).toHaveLength(1)
  })

  it('uses the same aggregate clock for an ordinary work change and its separate held-word ending', async () => {
    let at = 50
    const commands = createSqliteWorkCommands(store, () => at++)
    const first = await commands.recordOrdinaryWorkChange({ owner: input('live').owner,
      event: { type: 'work_retitled', piece: store.rootOf('owner')!.piece, title: 'Fictional title', by: 'giver' },
    })
    expect(first).toMatchObject({ is: 'written', entry: { ordinal: 7, at: 50 } })
    const ending = await commands.recordHeldWordEnding(input('live', 'cancelled', first.nextOrdinal))
    expect(ending).toMatchObject({ is: 'written', entry: { ordinal: 8, at: 51 } })
    expect(store.events('owner').map((row) => row.event.type))
      .toEqual(['message_queued', 'work_retitled', 'message_unqueued'])
  })
})
