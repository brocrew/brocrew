import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { createSqliteWorkRecordingFactory } from '../src/main/database/sqlite/work/live-recording'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('a captured work recording owns its existing live allocator observation', () => {
  let folder: string
  let database: AppDatabase
  let store: SessionStore
  let piece: string

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'brocrew-live-recording-'))
    database = openDatabase(join(folder, 'fixture.sqlite'))
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    store.create({ id: 'owner', provider: 'claude', profileId: 'owner', cwd: '/fictional', approvalMode: 'ask' })
    piece = store.rootOf('owner')!.piece
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
    rmSync(folder, { recursive: true, force: true })
  })

  function change(minimumOrdinal = 7, title = 'A fictional title') {
    return { minimumOrdinal, event: { type: 'work_retitled' as const, piece, title, by: 'giver' } }
  }

  function begin(previousOrdinal = -1, now: () => number = () => 20) {
    return createSqliteWorkRecordingFactory(store, now).beginWorkRecording({ conversation: 'owner', previousOrdinal })
  }

  function birth() {
    store.append('owner', 0, { type: 'status', state: 'idle' }, 1)
  }

  it('shares absent/absent and successful-own-write observations across its concrete operations without a max query', async () => {
    const next = vi.spyOn(store, 'nextOrdinal')
    const cuts = vi.spyOn(store, 'atomically')
    const stamp = store.lastOrdinalWrite.bind(store)
    vi.spyOn(store, 'lastOrdinalWrite').mockImplementation((id) => {
      expect(database.inTransaction).toBe(false)
      return stamp(id)
    })
    let time = 20
    const now = vi.fn(() => { expect(database.inTransaction).toBe(false); return time++ })
    const recording = await begin(-1, now)
    expect(cuts).not.toHaveBeenCalled()
    expect(now).not.toHaveBeenCalled()
    expect(await recording.recordOrdinaryWorkChange(change())).toMatchObject({ is: 'written', nextOrdinal: 8, entry: { ordinal: 7, at: 20 } })
    expect(await recording.recordHeldWords({ minimumOrdinal: 8, event: {
      type: 'message_queued', messageId: 'fictional-held', kind: 'notice', text: 'A fictional notice.',
    } })).toMatchObject({ is: 'written', nextOrdinal: 9, entry: { ordinal: 8 } })
    expect(await recording.recordHeldWordEnding({ minimumOrdinal: 9, event: {
      type: 'message_unqueued', messageId: 'fictional-held', reason: 'cancelled', text: 'A fictional notice.',
    } })).toMatchObject({ is: 'written', nextOrdinal: 10, entry: { ordinal: 9 } })
    expect(await recording.recordQuestionRow({ minimumOrdinal: 10, event: {
      type: 'request_routed', requestId: 'fictional-request', to: 'the-parent', parent: 'parent',
    } })).toMatchObject({ is: 'written', nextOrdinal: 11, entry: { ordinal: 10 } })
    expect(await recording.recordScheduledWork({ minimumOrdinal: 11, event: {
      type: 'scheduled_work', source: 'app/receipts', reset: true,
    } })).toMatchObject({ is: 'written', nextOrdinal: 12, entry: { ordinal: 11 } })
    expect(next).not.toHaveBeenCalled()
    expect(cuts).toHaveBeenCalledTimes(5)
    expect(now).toHaveBeenCalledTimes(5)
    expect(store.events('owner').map((row) => row.ordinal)).toEqual([7, 8, 9, 10, 11])
  })

  it('seeds only a matching birth ordinal without querying or sampling the clock', async () => {
    birth()
    const next = vi.spyOn(store, 'nextOrdinal')
    const cuts = vi.spyOn(store, 'atomically')
    const now = vi.fn(() => 20)
    const seeded = await begin(0, now)
    expect(next).not.toHaveBeenCalled()
    expect(cuts).not.toHaveBeenCalled()
    expect(now).not.toHaveBeenCalled()
    expect(await seeded.recordOrdinaryWorkChange(change(1))).toMatchObject({ is: 'written', entry: { ordinal: 1 } })
    expect(next).not.toHaveBeenCalled()
    const unseeded = await begin(-1, now)
    expect(await unseeded.recordOrdinaryWorkChange(change(1))).toMatchObject({ is: 'written', entry: { ordinal: 2 } })
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('keeps an initial observation-read failure raw and permits a later independent recording', async () => {
    const cause = new Error('fictional initial stamp failure')
    vi.spyOn(store, 'lastOrdinalWrite').mockImplementationOnce(() => { throw cause })
    const next = vi.spyOn(store, 'nextOrdinal')
    const cuts = vi.spyOn(store, 'atomically')
    const now = vi.fn(() => 20)
    await expect(begin(-1, now)).rejects.toBe(cause)
    expect(next).not.toHaveBeenCalled()
    expect(cuts).not.toHaveBeenCalled()
    expect(now).not.toHaveBeenCalled()
    const recording = await begin(-1, now)
    expect(await recording.recordOrdinaryWorkChange(change())).toMatchObject({ is: 'written', entry: { ordinal: 7 } })
  })

  it('refreshes before clock and append, retains the exact refresh failure and retries without consuming the failed reservation', async () => {
    birth()
    const now = vi.fn(() => 20)
    const recording = await begin(-1, now)
    const cause = new Error('fictional live refresh failure')
    const read = store.nextOrdinal.bind(store)
    const next = vi.spyOn(store, 'nextOrdinal').mockImplementation((id) => {
      expect(database.inTransaction).toBe(true)
      return read(id)
    }).mockImplementationOnce(() => { expect(database.inTransaction).toBe(true); throw cause })
    const append = vi.spyOn(store, 'append')
    const failed = await recording.recordOrdinaryWorkChange(change())
    expect(failed).toEqual({ is: 'failed', cause, boundary: 'record', nextOrdinal: 7 })
    expect(append).not.toHaveBeenCalled()
    expect(now).not.toHaveBeenCalled()
    expect(await recording.recordOrdinaryWorkChange(change())).toMatchObject({ is: 'written', nextOrdinal: 8, entry: { ordinal: 7 } })
    expect(next).toHaveBeenCalledTimes(2)
  })

  it('keeps the pre-reservation stamp-read failure outside the record boundary', async () => {
    const now = vi.fn(() => 20)
    const recording = await begin(-1, now)
    const cause = new Error('fictional live observation failure')
    vi.spyOn(store, 'lastOrdinalWrite').mockImplementationOnce(() => { throw cause })
    const next = vi.spyOn(store, 'nextOrdinal')
    const append = vi.spyOn(store, 'append')
    expect(await recording.recordOrdinaryWorkChange(change())).toEqual({ is: 'failed', cause, boundary: 'operation', nextOrdinal: 7 })
    expect(next).not.toHaveBeenCalled()
    expect(append).not.toHaveBeenCalled()
    expect(now).not.toHaveBeenCalled()
    expect(await recording.recordOrdinaryWorkChange(change())).toMatchObject({ is: 'written', entry: { ordinal: 7 } })
  })

  it('consumes the live reservation before a raw outside-transaction clock failure without adding a refresh', async () => {
    const cause = new Error('fictional live clock failure')
    const now = vi.fn(() => { expect(database.inTransaction).toBe(false); return 21 })
      .mockImplementationOnce(() => { expect(database.inTransaction).toBe(false); throw cause })
    const recording = await begin(-1, now)
    const next = vi.spyOn(store, 'nextOrdinal')
    const cuts = vi.spyOn(store, 'atomically')
    const append = vi.spyOn(store, 'append')
    expect(await recording.recordOrdinaryWorkChange(change())).toEqual({ is: 'failed', cause, boundary: 'operation', nextOrdinal: 8 })
    expect(cuts).not.toHaveBeenCalled()
    expect(append).not.toHaveBeenCalled()
    expect(await recording.recordOrdinaryWorkChange(change(8))).toMatchObject({ is: 'written', nextOrdinal: 9, entry: { ordinal: 8, at: 21 } })
    expect(next).not.toHaveBeenCalled()
    expect(cuts).toHaveBeenCalledTimes(1)
    expect(now).toHaveBeenCalledTimes(2)
  })

  it('does not remember a failed append and keeps the exact cause, reserved counter and later attempt', async () => {
    const recording = await begin()
    const cause = new Error('fictional live append failure')
    const stamp = vi.spyOn(store, 'lastOrdinalWrite')
    const append = vi.spyOn(store, 'append').mockImplementationOnce(() => { throw cause })
    expect(await recording.recordOrdinaryWorkChange(change())).toEqual({ is: 'failed', cause, boundary: 'record', nextOrdinal: 8 })
    expect(stamp).toHaveBeenCalledTimes(1)
    expect(append).toHaveBeenCalledTimes(1)
    expect(store.events('owner')).toEqual([])
    expect(await recording.recordOrdinaryWorkChange(change(8))).toMatchObject({ is: 'written', entry: { ordinal: 8 } })
  })

  it('keeps a postcommit remember-read failure raw with its row committed and refreshes on the next attempt', async () => {
    const recording = await begin()
    const cause = new Error('fictional successful-append observation failure')
    const stamp = store.lastOrdinalWrite.bind(store)
    vi.spyOn(store, 'lastOrdinalWrite').mockImplementationOnce(stamp).mockImplementationOnce(() => { throw cause })
    const next = vi.spyOn(store, 'nextOrdinal')
    expect(await recording.recordOrdinaryWorkChange(change())).toEqual({ is: 'failed', cause, boundary: 'operation', nextOrdinal: 8 })
    expect(store.events('owner').map((row) => row.ordinal)).toEqual([7])
    expect(next).not.toHaveBeenCalled()
    expect(await recording.recordOrdinaryWorkChange(change(8))).toMatchObject({ is: 'written', entry: { ordinal: 8 } })
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('retains actual SQL rollback and a fresh attempt after the failing append', async () => {
    const recording = await begin()
    database.exec(`CREATE TRIGGER fictional_live_recording_failure BEFORE INSERT ON events
      WHEN NEW.type = 'work_retitled'
      BEGIN SELECT RAISE(ABORT, 'fictional live recording failure'); END`)
    expect(await recording.recordOrdinaryWorkChange(change())).toMatchObject({
      is: 'failed', boundary: 'record', nextOrdinal: 8, cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' },
    })
    expect(store.events('owner')).toEqual([])
    database.exec('DROP TRIGGER fictional_live_recording_failure')
    expect(await recording.recordOrdinaryWorkChange(change(8))).toMatchObject({ is: 'written', entry: { ordinal: 8 } })
    expect(store.events('owner')).toHaveLength(1)
  })

  it('refreshes once after a competing outer rollback without treating its stamp ordinal as a floor', async () => {
    const recording = await begin()
    const rollback = new Error('fictional outer rollback')
    expect(() => store.atomically(() => {
      store.append('owner', 100, { type: 'status', state: 'idle' }, 1)
      throw rollback
    })).toThrow(rollback)
    const next = vi.spyOn(store, 'nextOrdinal')
    expect(await recording.recordOrdinaryWorkChange(change(0))).toMatchObject({ is: 'written', nextOrdinal: 1, entry: { ordinal: 0 } })
    expect(await recording.recordOrdinaryWorkChange(change(1))).toMatchObject({ is: 'written', nextOrdinal: 2, entry: { ordinal: 1 } })
    expect(next).toHaveBeenCalledTimes(1)
    expect(store.events('owner').map((row) => row.ordinal)).toEqual([0, 1])
  })

  it('distinguishes equal stamp fields on different objects', async () => {
    const rollback = new Error('fictional repeated rollback')
    const rolledBackAppend = () => expect(() => store.atomically(() => {
      store.append('owner', 0, { type: 'status', state: 'idle' }, 1)
      throw rollback
    })).toThrow(rollback)
    rolledBackAppend()
    const before = store.lastOrdinalWrite('owner')
    const recording = await begin(0)
    rolledBackAppend()
    const after = store.lastOrdinalWrite('owner')
    expect(after).toEqual(before)
    expect(after).not.toBe(before)
    const next = vi.spyOn(store, 'nextOrdinal')
    expect(await recording.recordOrdinaryWorkChange(change(1))).toMatchObject({ is: 'written', entry: { ordinal: 1 } })
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('does not erase a prior observation when an undefined mismatch refreshes successfully', async () => {
    birth()
    const cause = new Error('fictional clock failure after refresh')
    const now = vi.fn(() => { throw cause })
    const recording = await begin(0, now)
    vi.spyOn(store, 'lastOrdinalWrite').mockReturnValueOnce(undefined).mockReturnValueOnce(undefined)
    const next = vi.spyOn(store, 'nextOrdinal')
    expect(await recording.recordOrdinaryWorkChange(change(1))).toEqual({ is: 'failed', cause, boundary: 'operation', nextOrdinal: 2 })
    expect(await recording.recordOrdinaryWorkChange(change(2))).toEqual({ is: 'failed', cause, boundary: 'operation', nextOrdinal: 3 })
    expect(next).toHaveBeenCalledTimes(2)
    expect(store.events('owner')).toHaveLength(1)
  })

  it('observes another same-file store write without sharing the other recording observation', async () => {
    birth()
    const recording = await begin(0)
    const otherDatabase = openDatabase(join(folder, 'fixture.sqlite'))
    try {
      const other = createSessionStore(otherDatabase, () => 1)
      other.append('owner', 1, { type: 'status', state: 'idle' }, 2)
      const next = vi.spyOn(store, 'nextOrdinal')
      expect(await recording.recordOrdinaryWorkChange(change(1))).toMatchObject({ is: 'written', entry: { ordinal: 2 } })
      expect(await recording.recordOrdinaryWorkChange(change(3))).toMatchObject({ is: 'written', entry: { ordinal: 3 } })
      expect(next).toHaveBeenCalledTimes(1)
      expect(store.events('owner').map((row) => row.ordinal)).toEqual([0, 1, 2, 3])
    } finally {
      otherDatabase.close()
    }
  })

  it('keeps old and new captured lives independent under one factory and conversation', async () => {
    birth()
    const factory = createSqliteWorkRecordingFactory(store, () => 20)
    const older = await factory.beginWorkRecording({ conversation: 'owner', previousOrdinal: 0 })
    const newer = await factory.beginWorkRecording({ conversation: 'owner', previousOrdinal: 0 })
    const next = vi.spyOn(store, 'nextOrdinal')
    expect(await newer.recordOrdinaryWorkChange(change(1, 'New life'))).toMatchObject({ is: 'written', nextOrdinal: 2, entry: { ordinal: 1 } })
    expect(next).not.toHaveBeenCalled()
    expect(await older.recordOrdinaryWorkChange(change(1, 'Late old-life receipt'))).toMatchObject({ is: 'written', nextOrdinal: 3, entry: { ordinal: 2 } })
    expect(await older.recordOrdinaryWorkChange(change(3, 'Next old-life receipt'))).toMatchObject({ is: 'written', nextOrdinal: 4, entry: { ordinal: 3 } })
    expect(next).toHaveBeenCalledTimes(1)
    expect(await newer.recordOrdinaryWorkChange(change(2, 'Next new-life row'))).toMatchObject({ is: 'written', nextOrdinal: 5, entry: { ordinal: 4 } })
    expect(next).toHaveBeenCalledTimes(2)
    expect(store.events('owner').map((row) => row.ordinal)).toEqual([0, 1, 2, 3, 4])
  })

  it('uses the same observation for only the ordinary live portions of the existing update command', async () => {
    const recording = await begin()
    const next = vi.spyOn(store, 'nextOrdinal')
    const changed = await recording.recordWorkUpdate({
      owner: { minimumOrdinal: 7, deferOrdinary: false },
      title: change().event,
      status: null,
      resources: [],
      rebrief: null,
      close: null,
    })
    expect(changed.ownerNextOrdinal).toBe(8)
    expect(changed.publications).toMatchObject([{ is: 'written', entry: { ordinal: 7 } }])
    expect(next).not.toHaveBeenCalled()
    expect(await recording.recordOrdinaryWorkChange(change(8))).toMatchObject({ is: 'written', entry: { ordinal: 8 } })
    expect(next).not.toHaveBeenCalled()
  })
})
