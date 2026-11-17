import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { RecordWorkUpdateInput } from '../src/main/database/work'
import { WorkUpdateFailed } from '../src/main/database/work'
import { createSqliteWorkUpdateCommand } from '../src/main/database/sqlite/work/update-work'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('one update-work invocation preserves its separate commits and failed prefix', () => {
  let database: AppDatabase
  let store: SessionStore
  let commands: ReturnType<typeof createSqliteWorkUpdateCommand>
  let input: RecordWorkUpdateInput

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    for (const id of ['owner', 'passer', 'giver'])
      store.create({ id, provider: 'claude', cwd: '/fictional', approvalMode: 'ask', profileId: id })
    const piece = store.rootOf('owner')!.piece
    let clock = 10
    commands = createSqliteWorkUpdateCommand(store, () => clock++)
    input = {
      owner: { conversation: 'owner', minimumOrdinal: 0, deferOrdinary: false, state: 'live' },
      title: { type: 'work_retitled', piece, title: 'New title', by: 'giver' },
      status: { type: 'work_status_set', piece, line: 'Changed', by: 'giver' },
      resources: [{
        piece, role: 'input', title: 'fictional.md', summary: null, name: 'fictional.md',
        sha256: 'a'.repeat(64), bytes: 0, addedBy: 'giver',
      }],
      rebrief: { type: 'work_rebriefed', piece, brief: 'New brief', by: 'giver' },
      close: null,
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  function failEvent(type: string): void {
    database.exec(`CREATE TRIGGER fictional_event_failure BEFORE INSERT ON events
      WHEN NEW.type = '${type}'
      BEGIN SELECT RAISE(ABORT, 'fictional event failure'); END`)
  }

  function failResources(): void {
    database.exec(`CREATE TRIGGER fictional_resource_failure BEFORE INSERT ON work_resource
      BEGIN SELECT RAISE(ABORT, 'fictional resource failure'); END`)
  }

  it('commits title, status, resources and rebrief separately, in their original order', async () => {
    const commits: { rows: string[]; files: number }[] = []
    const stop = store.onCommitted((change) => {
      if (!change.resync) commits.push({
        rows: change.rows.map((row) => row.rowType),
        files: store.resourcesOf(input.title!.piece).length,
      })
    })
    try {
      const result = await commands.recordWorkUpdate(input)
      expect(commits.filter((cut) => cut.rows.length > 0)).toEqual([
        { rows: ['work_retitled'], files: 0 },
        { rows: ['work_status_set'], files: 0 },
        { rows: ['work_rebriefed'], files: 1 },
      ])
      expect(result.publications.map((row) => row.is)).toEqual(['written', 'written', 'written'])
      expect(result.resources).toHaveLength(1)
      expect(structuredClone(result)).toEqual(result)
    } finally { stop() }
  })

  async function rejected(operation: Promise<unknown>): Promise<WorkUpdateFailed> {
    try { await operation }
    catch (error) {
      expect(error).toBeInstanceOf(WorkUpdateFailed)
      return error as WorkUpdateFailed
    }
    throw new Error('fictional update unexpectedly succeeded')
  }

  it('retains committed title/status when resources fail and never writes the later brief', async () => {
    failResources()
    const error = await rejected(commands.recordWorkUpdate(input))
    expect(error.boundary).toBe('operation')
    expect(error.cause).toMatchObject({ message: 'fictional resource failure', code: 'SQLITE_CONSTRAINT_TRIGGER' })
    expect(error.progress.publications.map((row) => row.is === 'written' ? row.entry.event.type : row.is))
      .toEqual(['work_retitled', 'work_status_set'])
    expect(store.events('owner').map((row) => row.event.type)).toEqual(['work_retitled', 'work_status_set'])
    expect(store.resourcesOf(input.title!.piece)).toEqual([])
  })

  it('retains the exact live clock error outside the write wrapper and preserves its prefix', async () => {
    const clockFailure = new Error('fictional clock failure')
    let reads = 0
    const timed = createSqliteWorkUpdateCommand(store, () => {
      if (++reads === 2) throw clockFailure
      return reads
    })
    const error = await rejected(timed.recordWorkUpdate(input))
    expect(error.boundary).toBe('operation')
    expect(error.cause).toBe(clockFailure)
    expect(error.progress.ownerNextOrdinal).toBe(2)
    expect(error.progress.publications.map((row) => row.is)).toEqual(['written'])
    expect(store.events('owner').map((row) => row.event.type)).toEqual(['work_retitled'])
    expect(store.resourcesOf(input.title!.piece)).toEqual([])
  })

  it('terminates a live status failure before resources/rebrief and lets the next operation attempt again', async () => {
    failEvent('work_status_set')
    const append = vi.spyOn(store, 'append')
    const error = await rejected(commands.recordWorkUpdate(input))
    expect(error.boundary).toBe('record')
    expect(error.cause).toMatchObject({ message: 'fictional event failure', code: 'SQLITE_CONSTRAINT_TRIGGER' })
    expect(error.progress.publications.map((row) => row.is)).toEqual(['written'])
    expect(error.progress.ownerNextOrdinal).toBe(2)
    expect(append.mock.calls.map((call) => call[2].type)).toEqual(['work_retitled', 'work_status_set'])
    expect(store.events('owner').map((row) => row.event.type)).toEqual(['work_retitled'])
    expect(store.resourcesOf(input.title!.piece)).toEqual([])
    database.exec('DROP TRIGGER fictional_event_failure')
    const next = await commands.recordWorkUpdate({ ...input,
      owner: { ...input.owner, minimumOrdinal: error.progress.ownerNextOrdinal },
      title: null, rebrief: null,
    })
    expect(next.publications.map((row) => row.is)).toEqual(['written'])
    expect(next.resources).toHaveLength(1)
    expect(store.events('owner').map((row) => row.event.type)).toEqual(['work_retitled', 'work_status_set'])
  })

  it('retains the stopped-owner failure for logging and still attempts later ordinary writes', async () => {
    failEvent('work_retitled')
    const result = await commands.recordWorkUpdate({ ...input,
      owner: { ...input.owner, state: 'stopped' },
    })
    expect(result.publications.map((row) => row.is)).toEqual(['write-failed', 'written', 'written'])
    expect(result.publications[0]).toMatchObject({ cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' } })
    expect(store.events('owner').map((row) => row.event.type)).toEqual(['work_status_set', 'work_rebriefed'])
    expect(result.resources).toHaveLength(1)
  })

  it('keeps the stopped-owner clock read within its suppressed per-operation write failure', async () => {
    let reads = 0
    const clockFailure = new Error('fictional clock failure')
    const timed = createSqliteWorkUpdateCommand(store, () => {
      if (++reads === 1) throw clockFailure
      return reads
    })
    const result = await timed.recordWorkUpdate({ ...input, owner: { ...input.owner, state: 'stopped' } })
    expect(result.publications[0]).toEqual({ is: 'write-failed', cause: clockFailure })
    expect(store.events('owner').map((row) => row.event.type)).toEqual(['work_status_set', 'work_rebriefed'])
  })

  it('defers ordinary starting rows while keeping the independent resource transaction now', async () => {
    const result = await commands.recordWorkUpdate({ ...input,
      owner: { ...input.owner, deferOrdinary: true, state: 'starting' },
    })
    expect(result.publications.map((row) => row.is)).toEqual(['deferred', 'deferred', 'deferred'])
    expect(store.events('owner')).toEqual([])
    expect(result.resources).toHaveLength(1)
    expect(result.closed).toBeNull()
  })

  it('does not defer a later brief when the starting-owner resource batch fails', async () => {
    failResources()
    const error = await rejected(commands.recordWorkUpdate({ ...input,
      owner: { ...input.owner, deferOrdinary: true, state: 'starting' },
    }))
    expect(error.progress.publications.flatMap((row) => row.is === 'deferred' ? [row.event.type] : []))
      .toEqual(['work_retitled', 'work_status_set'])
    expect(error.progress.closed).toBeNull()
    expect(error.boundary).toBe('operation')
  })

  it('rejects a starting-owner close within its original write boundary, keeping earlier resources', async () => {
    const error = await rejected(commands.recordWorkUpdate({ ...input,
      owner: { ...input.owner, deferOrdinary: true, state: 'starting' },
      close: { event: { type: 'work_closed', piece: input.title!.piece, by: 'giver' }, copies: [] },
    }))
    expect(error.boundary).toBe('record')
    expect(error.cause).toMatchObject({ message: expect.stringContaining('is starting') })
    expect(error.progress.closed).toBeNull()
    expect(error.progress.resources).toHaveLength(1)
    expect(error.progress.publications.map((row) => row.is)).toEqual(['deferred', 'deferred', 'deferred'])
    expect(store.events('owner')).toEqual([])
  })

  it('reads the current native ordinal and honours the live minimum for each cut', async () => {
    store.append('owner', 5, { type: 'work_retitled', piece: input.title!.piece, title: 'Earlier', by: 'giver' }, 2)
    const result = await commands.recordWorkUpdate({ ...input, owner: { ...input.owner, minimumOrdinal: 8 } })
    expect(result.publications.flatMap((row) => row.is === 'written' ? [row.entry.ordinal] : []))
      .toEqual([8, 9, 10])
    const next = await commands.recordWorkUpdate({ ...input, status: null, rebrief: null, resources: [] })
    expect(next.publications.flatMap((row) => row.is === 'written' ? [row.entry.ordinal] : [])).toEqual([11])
  })

  it('rolls back the whole close/copy group while preserving the earlier update commits', async () => {
    const piece = input.title!.piece
    store.append('owner', 0, { type: 'question_asked', requestId: 'owner_question', piece, prompt: 'Help?',
      questions: [{ id: 'answer', prompt: 'Help?', options: [] }],
    }, 2)
    store.append('owner', 1, { type: 'request_routed', requestId: 'owner_question', to: 'a-person' }, 3)
    store.append('passer', 0, { type: 'question_asked', requestId: 'copy', prompt: 'Help?',
      questions: [{ id: 'answer', prompt: 'Help?', options: [] }],
    }, 2)
    store.append('passer', 1, { type: 'request_routed', requestId: 'copy', to: 'a-person' }, 3)
    failEvent('question_ended_with_its_piece')
    const error = await rejected(commands.recordWorkUpdate({ ...input, rebrief: null,
      close: { event: { type: 'work_closed', piece, by: 'giver' }, copies: [
        { requestId: 'copy', conversation: 'passer', minimumOrdinal: 2 },
      ] },
    }))
    expect(error.boundary).toBe('record')
    expect(error.progress.closed).toBeNull()
    expect(error.progress.publications.map((row) => row.is)).toEqual(['written', 'written'])
    expect(store.events('owner').map((row) => row.event.type)).not.toContain('work_closed')
    expect(store.routedRequestsOf('passer')[0]?.state).toBe('open')
    expect(store.resourcesOf(piece)).toHaveLength(1)
  })
})
