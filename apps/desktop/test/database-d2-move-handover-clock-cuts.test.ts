import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { createSqliteMoveCommands } from '../src/main/database/sqlite/work/move-request'
import { createSqliteWorkCommands } from '../src/main/database/sqlite/work'
import type { RecordMoveHandoverInput } from '../src/main/database/work'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('move handover retains its strict transaction clock boundary', () => {
  let database: AppDatabase
  let store: SessionStore
  let input: RecordMoveHandoverInput

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    store.create({ id: 'target', provider: 'claude', cwd: '/fictional', approvalMode: 'ask', profileId: 'target' })
    store.append('target', 0, {
      type: 'message_queued', messageId: 'move-source-request', kind: 'work', text: 'Fictional moved work.',
      movedFrom: { sessionId: 'source', name: 'Source', ordinal: 0, requestId: 'request' },
    }, 10)
    input = { sessionId: 'target', minimumOrdinal: 7,
      event: { type: 'message_unqueued', messageId: 'move-source-request', reason: 'handover' },
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  function stillQueued(): void {
    expect(store.messagesWaitingIn('target')).toHaveLength(1)
    expect(store.events('target').map((row) => row.event.type)).toEqual(['message_queued'])
  }

  it('reads ordinal then the same aggregate clock inside the transaction and returns the actual time', async () => {
    const order: string[] = []
    const next = store.nextOrdinal.bind(store)
    vi.spyOn(store, 'nextOrdinal').mockImplementation((id) => { order.push('ordinal'); return next(id) })
    const append = store.append.bind(store)
    vi.spyOn(store, 'append').mockImplementation((...args) => { order.push('append'); return append(...args) })
    const now = vi.fn(() => {
      expect(database.inTransaction).toBe(true)
      expect(order).toEqual(['ordinal'])
      expect(store.messagesWaitingIn('target')).toHaveLength(1)
      order.push('clock')
      return 43
    })
    const entry = await createSqliteWorkCommands(store, now).recordMoveHandover(input)
    expect(now).toHaveBeenCalledTimes(1)
    expect(order).toEqual(['ordinal', 'clock', 'append'])
    expect(entry).toMatchObject({ sessionId: 'target', ordinal: 7, at: 43, event: input.event })
    expect(store.events('target').at(-1)).toEqual({ ordinal: 7, at: 43, event: input.event })
    expect(store.messagesWaitingIn('target')).toEqual([])
  })

  it('does not consume the clock after an ordinal failure and retains that exact strict error', async () => {
    const cause = new Error('fictional handover ordinal failure')
    vi.spyOn(store, 'nextOrdinal').mockImplementationOnce(() => { throw cause })
    const append = vi.spyOn(store, 'append')
    const now = vi.fn(() => 43)
    await expect(createSqliteMoveCommands(store, now).recordMoveHandover(input)).rejects.toBe(cause)
    expect(now).not.toHaveBeenCalled()
    expect(append).not.toHaveBeenCalled()
    stillQueued()
  })

  it('rolls back a clock fault inside the transaction and preserves its original error', async () => {
    const cause = new Error('fictional handover clock failure')
    const now = vi.fn(() => {
      expect(database.inTransaction).toBe(true)
      store.append('target', 1, { type: 'assistant_message', text: 'A fictional clock-side fault marker.' }, 20)
      throw cause
    })
    await expect(createSqliteMoveCommands(store, now).recordMoveHandover(input)).rejects.toBe(cause)
    expect(now).toHaveBeenCalledTimes(1)
    stillQueued()
  })

  it('retains an append error without ordinary recording wrapping or a success receipt', async () => {
    const cause = new Error('fictional strict handover append failure')
    vi.spyOn(store, 'append').mockImplementationOnce(() => { throw cause })
    const now = vi.fn(() => 43)
    await expect(createSqliteMoveCommands(store, now).recordMoveHandover(input)).rejects.toBe(cause)
    expect(now).toHaveBeenCalledTimes(1)
    stillQueued()
  })

  it('keeps a native insert failure raw and leaves the queue for a later independent attempt', async () => {
    database.exec(`CREATE TRIGGER fictional_clock_handover_failure BEFORE INSERT ON events
      WHEN NEW.type = 'message_unqueued'
      BEGIN SELECT RAISE(ABORT, 'fictional clock handover failure'); END`)
    let at = 40
    const now = vi.fn(() => ++at)
    const commands = createSqliteMoveCommands(store, now)
    await expect(commands.recordMoveHandover(input)).rejects.toMatchObject({ code: 'SQLITE_CONSTRAINT_TRIGGER' })
    expect(now).toHaveBeenCalledTimes(1)
    stillQueued()
    database.exec('DROP TRIGGER fictional_clock_handover_failure')
    const entry = await commands.recordMoveHandover(input)
    expect(now).toHaveBeenCalledTimes(2)
    expect(entry.at).toBe(42)
    expect(store.messagesWaitingIn('target')).toEqual([])
    expect(store.events('target').filter((row) => row.event.type === 'message_unqueued')).toHaveLength(1)
  })
  it('retains native rollback and error classification, then gives a later attempt its own clock', async () => {
    database.exec(`CREATE TRIGGER fictional_handover_clock_native_failure BEFORE INSERT ON events
      WHEN NEW.type = 'message_unqueued'
      BEGIN SELECT RAISE(ABORT, 'fictional strict handover native failure'); END`)
    let nextAt = 43
    const now = vi.fn(() => nextAt++)
    const commands = createSqliteMoveCommands(store, now)
    await expect(commands.recordMoveHandover(input)).rejects.toMatchObject({ code: 'SQLITE_CONSTRAINT_TRIGGER' })
    expect(now).toHaveBeenCalledTimes(1)
    stillQueued()
    database.exec('DROP TRIGGER fictional_handover_clock_native_failure')
    const entry = await commands.recordMoveHandover(input)
    expect(now).toHaveBeenCalledTimes(2)
    expect(entry).toMatchObject({ ordinal: 7, at: 44 })
    expect(store.messagesWaitingIn('target')).toEqual([])
    expect(store.events('target').filter((row) => row.event.type === 'message_unqueued')).toHaveLength(1)
  })
})
