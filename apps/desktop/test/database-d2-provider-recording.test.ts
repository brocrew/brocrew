import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { createSqliteWorkRecordingFactory } from '../src/main/database/sqlite/work/live-recording'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('provider rows use the captured work recording and their existing explicit timestamp', () => {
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

  function input(minimumOrdinal = 7, at = 0) {
    return { minimumOrdinal, at, event: { type: 'assistant_delta' as const, text: 'Fictional provider words.' } }
  }

  function begin(now: () => number, previousOrdinal = -1) {
    return createSqliteWorkRecordingFactory(store, now).beginWorkRecording({ conversation: 'owner', previousOrdinal })
  }

  it('keeps explicit timestamp zero and never samples the aggregate clock for the provider row', async () => {
    const now = vi.fn(() => { throw new Error('the provider row must not read the aggregate clock') })
    const stamp = store.lastOrdinalWrite.bind(store)
    vi.spyOn(store, 'lastOrdinalWrite').mockImplementation((id) => {
      expect(database.inTransaction).toBe(false)
      return stamp(id)
    })
    const recording = await begin(now)
    const next = vi.spyOn(store, 'nextOrdinal')
    const cuts = vi.spyOn(store, 'atomically')
    const append = store.append.bind(store)
    vi.spyOn(store, 'append').mockImplementation((...args) => {
      expect(database.inTransaction).toBe(true)
      expect(args[3]).toBe(0)
      return append(...args)
    })
    const row = input()
    expect(await recording.recordProviderEvent(row)).toEqual({
      is: 'written', nextOrdinal: 8,
      entry: { sessionId: 'owner', ordinal: 7, event: row.event, at: 0 },
    })
    expect(next).not.toHaveBeenCalled()
    expect(cuts).toHaveBeenCalledTimes(1)
    expect(now).not.toHaveBeenCalled()
    expect(store.events('owner')).toMatchObject([{ ordinal: 7, event: row.event, at: 0 }])
  })

  it('shares one own-write observation across provider, ordinary and provider writes', async () => {
    const now = vi.fn(() => 41)
    const recording = await begin(now)
    const next = vi.spyOn(store, 'nextOrdinal')
    expect(await recording.recordProviderEvent(input(7, 40))).toMatchObject({ is: 'written', nextOrdinal: 8 })
    expect(await recording.recordOrdinaryWorkChange({ minimumOrdinal: 8, event: {
      type: 'work_retitled', piece: store.rootOf('owner')!.piece, title: 'Fictional title', by: 'giver',
    } })).toMatchObject({ is: 'written', nextOrdinal: 9 })
    expect(await recording.recordProviderEvent(input(9, 42))).toMatchObject({ is: 'written', nextOrdinal: 10 })
    expect(next).not.toHaveBeenCalled()
    expect(now).toHaveBeenCalledTimes(1)
    expect(store.events('owner').map((row) => [row.ordinal, row.at, row.event.type])).toEqual([
      [7, 40, 'assistant_delta'], [8, 41, 'work_retitled'], [9, 42, 'assistant_delta'],
    ])
  })

  it('reports no allocation for a raw stamp-read failure and permits a fresh provider attempt', async () => {
    const now = vi.fn(() => 20)
    const recording = await begin(now)
    const cause = new Error('fictional provider stamp failure')
    vi.spyOn(store, 'lastOrdinalWrite').mockImplementationOnce(() => { throw cause })
    const next = vi.spyOn(store, 'nextOrdinal')
    const append = vi.spyOn(store, 'append')
    const failed = await recording.recordProviderEvent(input())
    expect(failed).toEqual({ is: 'failed', cause, boundary: 'operation', nextOrdinal: 7, allocatedOrdinal: null })
    if (failed.is !== 'failed') throw new Error('the provider stamp failure was not returned')
    expect(failed.cause).toBe(cause)
    expect(next).not.toHaveBeenCalled()
    expect(append).not.toHaveBeenCalled()
    expect(now).not.toHaveBeenCalled()
    expect(await recording.recordProviderEvent(input(7, 24))).toMatchObject({ is: 'written', entry: { ordinal: 7, at: 24 } })
  })

  it('reports no allocation for a conditional refresh failure and preserves the native cause and later attempt', async () => {
    store.append('owner', 0, { type: 'status', state: 'idle' }, 1)
    const now = vi.fn(() => 20)
    const recording = await begin(now)
    const cause = new Error('fictional provider refresh failure')
    const read = store.nextOrdinal.bind(store)
    const next = vi.spyOn(store, 'nextOrdinal').mockImplementation((id) => {
      expect(database.inTransaction).toBe(true)
      return read(id)
    }).mockImplementationOnce(() => { expect(database.inTransaction).toBe(true); throw cause })
    const append = vi.spyOn(store, 'append')
    const failed = await recording.recordProviderEvent(input())
    expect(failed).toEqual({ is: 'failed', cause, boundary: 'record', nextOrdinal: 7, allocatedOrdinal: null })
    if (failed.is !== 'failed') throw new Error('the provider refresh failure was not returned')
    expect(failed.cause).toBe(cause)
    expect(append).not.toHaveBeenCalled()
    expect(now).not.toHaveBeenCalled()
    expect(await recording.recordProviderEvent(input(7, 24))).toMatchObject({ is: 'written', nextOrdinal: 8, entry: { ordinal: 7, at: 24 } })
    expect(next).toHaveBeenCalledTimes(2)
    expect(store.events('owner').map((row) => row.ordinal)).toEqual([0, 7])
  })

  it('retains allocated ordinal zero on append failure without remembering or inventing a committed row', async () => {
    const now = vi.fn(() => 20)
    const recording = await begin(now)
    const cause = new Error('fictional provider append failure')
    const stamp = vi.spyOn(store, 'lastOrdinalWrite')
    const next = vi.spyOn(store, 'nextOrdinal')
    vi.spyOn(store, 'append').mockImplementationOnce(() => { throw cause })
    const failed = await recording.recordProviderEvent(input(0, 12))
    expect(failed).toEqual({ is: 'failed', cause, boundary: 'record', nextOrdinal: 1, allocatedOrdinal: 0 })
    if (failed.is !== 'failed') throw new Error('the provider append failure was not returned')
    expect(failed.cause).toBe(cause)
    expect(stamp).toHaveBeenCalledTimes(1)
    expect(store.events('owner')).toEqual([])
    expect(await recording.recordProviderEvent(input(1, 13))).toMatchObject({ is: 'written', nextOrdinal: 2, entry: { ordinal: 1, at: 13 } })
    expect(next).not.toHaveBeenCalled()
    expect(now).not.toHaveBeenCalled()
  })

  it('retains the actual allocation and committed row when the postcommit remember sample fails raw', async () => {
    const now = vi.fn(() => 20)
    const recording = await begin(now)
    const cause = new Error('fictional provider remember failure')
    const stamp = store.lastOrdinalWrite.bind(store)
    vi.spyOn(store, 'lastOrdinalWrite').mockImplementationOnce(stamp).mockImplementationOnce(() => { throw cause })
    const next = vi.spyOn(store, 'nextOrdinal')
    const failed = await recording.recordProviderEvent(input(7, 14))
    expect(failed).toEqual({ is: 'failed', cause, boundary: 'operation', nextOrdinal: 8, allocatedOrdinal: 7 })
    if (failed.is !== 'failed') throw new Error('the provider remember failure was not returned')
    expect(failed.cause).toBe(cause)
    expect(store.events('owner').map((row) => [row.ordinal, row.at])).toEqual([[7, 14]])
    expect(next).not.toHaveBeenCalled()
    expect(await recording.recordProviderEvent(input(8, 15))).toMatchObject({ is: 'written', nextOrdinal: 9, entry: { ordinal: 8, at: 15 } })
    expect(next).toHaveBeenCalledTimes(1)
    expect(now).not.toHaveBeenCalled()
  })

  it('retains actual SQL append rollback, its allocated phase and a subsequent independent attempt', async () => {
    const now = vi.fn(() => 20)
    const recording = await begin(now)
    database.exec(`CREATE TRIGGER fictional_provider_recording_failure BEFORE INSERT ON events
      WHEN NEW.type = 'assistant_delta'
      BEGIN SELECT RAISE(ABORT, 'fictional provider recording failure'); END`)
    expect(await recording.recordProviderEvent(input(7, 16))).toMatchObject({
      is: 'failed', boundary: 'record', nextOrdinal: 8, allocatedOrdinal: 7,
      cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' },
    })
    expect(store.events('owner')).toEqual([])
    database.exec('DROP TRIGGER fictional_provider_recording_failure')
    expect(await recording.recordProviderEvent(input(8, 17))).toMatchObject({ is: 'written', entry: { ordinal: 8, at: 17 } })
    expect(store.events('owner').map((row) => [row.ordinal, row.at])).toEqual([[8, 17]])
    expect(now).not.toHaveBeenCalled()
  })
})
