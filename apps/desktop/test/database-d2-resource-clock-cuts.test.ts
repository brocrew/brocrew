import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { createSqliteWorkResourceCommands } from '../src/main/database/sqlite/work/resources'
import { createSqliteWorkCommands } from '../src/main/database/sqlite/work'
import type { NewWorkResource, PassedUpQuestionEnding } from '../src/main/database/work'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('reply and piece-copy clocks remain at their original native transaction cuts', () => {
  let database: AppDatabase
  let store: SessionStore
  let piece: string
  let copies: PassedUpQuestionEnding[]

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    for (const id of ['owner', 'passer'])
      store.create({ id, provider: 'claude', cwd: '/fictional', approvalMode: 'ask', profileId: id })
    piece = store.rootOf('owner')!.piece
    copies = ['first', 'second'].map((requestId, index) => {
      store.append('passer', index * 2, { type: 'question_asked', requestId, prompt: requestId,
        questions: [{ id: 'answer', prompt: requestId, options: [] }],
      }, 1)
      store.append('passer', index * 2 + 1, { type: 'request_routed', requestId, to: 'a-person' }, 2)
      return { requestId, target: { conversation: 'passer', minimumOrdinal: 4 } }
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  function resource(name: string): NewWorkResource {
    return { piece, role: 'made', title: name, summary: null, name,
      sha256: 'a'.repeat(64), bytes: 0, addedBy: 'owner' }
  }

  function reply() {
    return { conversation: 'owner', minimumOrdinal: 0, at: 30,
      resources: [resource('first.md'), resource('second.md')],
      reply: { type: 'work_replied' as const, piece, outcome: 'done' as const, summary: 'Fictional reply.' },
      resultIndex: 1, copies,
    }
  }

  function ending() {
    return { owner: { conversation: 'owner', minimumOrdinal: 0 },
      event: { type: 'work_closed' as const, piece, by: 'giver' }, ending: 'work-closed' as const, copies,
    }
  }

  function unchanged(): void {
    expect(store.events('owner')).toEqual([])
    expect(store.resourcesOf(piece)).toEqual([])
    expect(store.routedRequestsOf('passer').map((row) => row.state)).toEqual(['open', 'open'])
  }

  function failEvent(type: string, requestId?: string): void {
    database.exec(`CREATE TRIGGER fictional_row_failure BEFORE INSERT ON events
      WHEN NEW.type = '${type}' ${requestId === undefined ? '' : `AND json_extract(NEW.payload, '$.requestId') = '${requestId}'`}
      BEGIN SELECT RAISE(ABORT, 'fictional row failure'); END`)
  }

  it('samples each copy after reply/resources and inside their transaction, preserving the reply own at', async () => {
    const observed: number[] = []
    const now = vi.fn(() => {
      expect(database.inTransaction).toBe(true)
      expect(store.events('owner').map((row) => row.event.type)).toEqual(['work_replied'])
      expect(store.resourcesOf(piece)).toHaveLength(2)
      observed.push(store.events('passer').filter((row) => row.event.type === 'question_ended_with_its_piece').length)
      return 40 + observed.length - 1
    })
    const result = await createSqliteWorkCommands(store, now).recordWorkReply(reply())
    expect(observed).toEqual([0, 1])
    expect(now).toHaveBeenCalledTimes(2)
    expect(result.entry.at).toBe(30)
    expect(result.resources.map((row) => row.createdAt)).toEqual([30, 30])
    expect(result.passedUp.map((entry) => entry.at)).toEqual([40, 41])
    expect(store.events('passer').filter((row) => row.event.type === 'question_ended_with_its_piece')
      .map((row) => row.at)).toEqual([40, 41])
  })

  it('samples owner then each copy after the previous row, inside the one ending transaction', async () => {
    const observed: number[] = []
    const now = vi.fn(() => {
      expect(database.inTransaction).toBe(true)
      observed.push(store.events('owner').length + store.events('passer')
        .filter((row) => row.event.type === 'question_ended_with_its_piece').length)
      return 70 + observed.length - 1
    })
    const entries = await createSqliteWorkResourceCommands(store, now).recordPieceEnding(ending())
    expect(observed).toEqual([0, 1, 2])
    expect(entries.map((entry) => entry.at)).toEqual([70, 71, 72])
    expect(now).toHaveBeenCalledTimes(3)
  })

  it('rolls back resources, reply and an earlier copy on a later copy clock failure', async () => {
    const cause = new Error('fictional second copy clock failure')
    let reads = 0
    const now = vi.fn(() => {
      if (++reads === 2) {
        expect(database.inTransaction).toBe(true)
        expect(store.events('owner')).toHaveLength(1)
        expect(store.resourcesOf(piece)).toHaveLength(2)
        expect(store.events('passer').flatMap(({ event }) =>
          event.type === 'question_ended_with_its_piece' ? [event.requestId] : [])).toEqual(['first'])
        throw cause
      }
      return 40
    })
    const committed = vi.fn()
    const stop = store.onCommitted(committed)
    try {
      await expect(createSqliteWorkResourceCommands(store, now).recordWorkReply(reply())).rejects.toBe(cause)
      unchanged()
      expect(now).toHaveBeenCalledTimes(2)
      expect(committed).not.toHaveBeenCalled()
    } finally { stop() }
  })

  it('rolls back the owner row when its first copy clock fails and does not sample the later copy', async () => {
    const cause = new Error('fictional first copy clock failure')
    let reads = 0
    const now = vi.fn(() => {
      if (++reads === 2) {
        expect(database.inTransaction).toBe(true)
        expect(store.events('owner').map((row) => row.event.type)).toEqual(['work_closed'])
        throw cause
      }
      return 70
    })
    await expect(createSqliteWorkResourceCommands(store, now).recordPieceEnding(ending())).rejects.toBe(cause)
    unchanged()
    expect(now).toHaveBeenCalledTimes(2)
  })

  it('consumes no copy clock after a resource insert fails', async () => {
    database.exec(`CREATE TRIGGER fictional_resource_failure BEFORE INSERT ON work_resource
      WHEN NEW.name = 'second.md'
      BEGIN SELECT RAISE(ABORT, 'fictional resource failure'); END`)
    const now = vi.fn(() => 40)
    await expect(createSqliteWorkResourceCommands(store, now).recordWorkReply(reply()))
      .rejects.toThrow('fictional resource failure')
    unchanged()
    expect(now).not.toHaveBeenCalled()
  })

  it('consumes no copy clock after the own reply append fails', async () => {
    failEvent('work_replied')
    const now = vi.fn(() => 40)
    await expect(createSqliteWorkResourceCommands(store, now).recordWorkReply(reply())).rejects.toThrow('fictional row failure')
    unchanged()
    expect(now).not.toHaveBeenCalled()
  })

  it('does not read the second copy clock when the first copy append fails', async () => {
    failEvent('question_ended_with_its_piece', 'first')
    const now = vi.fn(() => 40)
    await expect(createSqliteWorkResourceCommands(store, now).recordWorkReply(reply())).rejects.toThrow('fictional row failure')
    unchanged()
    expect(now).toHaveBeenCalledTimes(1)
  })

  it('does not read any copy clock after the owner ending append fails', async () => {
    failEvent('work_closed')
    const now = vi.fn(() => 70)
    await expect(createSqliteWorkResourceCommands(store, now).recordPieceEnding(ending())).rejects.toThrow('fictional row failure')
    unchanged()
    expect(now).toHaveBeenCalledTimes(1)
  })

  it.each(['reply', 'ending'] as const)('reads the native copy ordinal before its clock for %s', async (operation) => {
    const cause = new Error('fictional copy ordinal failure')
    const next = store.nextOrdinal.bind(store)
    vi.spyOn(store, 'nextOrdinal').mockImplementation((id) => {
      if (id === 'passer') throw cause
      return next(id)
    })
    const now = vi.fn(() => 70)
    const commands = createSqliteWorkResourceCommands(store, now)
    await expect(operation === 'reply' ? commands.recordWorkReply(reply()) : commands.recordPieceEnding(ending()))
      .rejects.toBe(cause)
    unchanged()
    expect(now).toHaveBeenCalledTimes(operation === 'reply' ? 0 : 1)
  })

  it('does not resample a reply own timestamp or a separately kept resource stamp', async () => {
    const now = vi.fn(() => 999)
    const commands = createSqliteWorkResourceCommands(store, now)
    const result = await commands.recordWorkReply({ ...reply(), copies: [] })
    expect(result.entry.at).toBe(30)
    expect(result.resources.map((row) => row.createdAt)).toEqual([30, 30])
    const kept = await commands.keepWorkResources({ resources: [resource('kept.md')], at: 50 })
    expect(kept[0]?.createdAt).toBe(50)
    expect(now).not.toHaveBeenCalled()
  })
})
