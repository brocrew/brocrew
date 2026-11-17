import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { createSqliteWorkCommands } from '../src/main/database/sqlite/work'
import type { QuestionRowEvent, RecordQuestionRowInput } from '../src/main/database/work'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const types = ['question_asked', 'request_routed'] as const
const stages = ['ordinal', 'clock', 'append'] as const

describe('initial question rows retain separate ordinary live write boundaries', () => {
  let database: AppDatabase
  let store: SessionStore

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    store.create({ id: 'parent', provider: 'claude', profileId: 'parent', cwd: '/fictional', approvalMode: 'ask' })
    store.create({ id: 'owner', provider: 'claude', profileId: 'owner', cwd: '/fictional', approvalMode: 'ask', parentSessionId: 'parent' })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  function input(type: QuestionRowEvent['type'], minimumOrdinal = 7): RecordQuestionRowInput {
    const root = store.rootOf('parent')!
    const event: QuestionRowEvent = type === 'question_asked' ? {
      type, requestId: 'req_fictional', piece: root.piece, label: root.label,
      prompt: 'Which fictional note should be checked?',
      questions: [{ id: 'answer', prompt: 'Which fictional note should be checked?',
        options: [{ label: 'The first note' }, { label: 'The second note' }], allowOther: true,
      }],
    } : { type, requestId: 'req_fictional', to: 'the-parent', parent: 'parent' }
    return { owner: { conversation: 'owner', minimumOrdinal, state: 'live' }, event }
  }

  it.each(types)('records %s alone using two native cuts and the same outside-record clock', async (type) => {
    const asked = input(type)
    const cuts = vi.spyOn(store, 'atomically')
    const read = vi.spyOn(store, 'recordedOne')
    const realOrdinal = store.nextOrdinal.bind(store)
    vi.spyOn(store, 'nextOrdinal').mockImplementation((id) => {
      expect(database.inTransaction).toBe(true)
      return realOrdinal(id)
    })
    const append = vi.spyOn(store, 'append')
    const now = vi.fn(() => {
      expect(database.inTransaction).toBe(false)
      expect(append).not.toHaveBeenCalled()
      return 30
    })
    const result = await createSqliteWorkCommands(store, now).recordQuestionRow(asked)
    expect(result).toEqual({ is: 'written', nextOrdinal: 8,
      entry: { sessionId: 'owner', ordinal: 7, at: 30, event: asked.event },
    })
    expect(cuts).toHaveBeenCalledTimes(2)
    expect(now).toHaveBeenCalledTimes(1)
    expect(read).not.toHaveBeenCalled()
    expect(store.events('owner')).toEqual([{ ordinal: 7, at: 30, event: asked.event }])
  })

  it.each(types.flatMap((type) => stages.map((stage) => ({ type, stage }))))(
    'retains $type cause, boundary and reservation at the $stage cut without blocking a later row',
    async ({ type, stage }) => {
      const asked = input(type)
      const cause = new Error(`fictional ${type} ${stage} failure`)
      const cuts = vi.spyOn(store, 'atomically')
      const append = vi.spyOn(store, 'append')
      const now = vi.fn(() => { expect(database.inTransaction).toBe(false); return 31 })
      if (stage === 'ordinal') vi.spyOn(store, 'nextOrdinal').mockImplementationOnce(() => { throw cause })
      if (stage === 'clock') now.mockImplementationOnce(() => { expect(database.inTransaction).toBe(false); throw cause })
      if (stage === 'append') append.mockImplementationOnce(() => { throw cause })
      const commands = createSqliteWorkCommands(store, now)
      const result = await commands.recordQuestionRow(asked)
      expect(result).toEqual({ is: 'failed', cause, nextOrdinal: stage === 'ordinal' ? 7 : 8,
        boundary: stage === 'clock' ? 'operation' : 'record',
      })
      if (result.is !== 'failed') throw new Error('the original question-row failure was not retained')
      expect(result.cause).toBe(cause)
      expect(now).toHaveBeenCalledTimes(stage === 'ordinal' ? 0 : 1)
      expect(append).toHaveBeenCalledTimes(stage === 'append' ? 1 : 0)
      expect(cuts).toHaveBeenCalledTimes(stage === 'append' ? 2 : 1)
      expect(store.events('owner')).toEqual([])
      const next = await commands.recordQuestionRow({ ...asked, owner: { ...asked.owner, minimumOrdinal: result.nextOrdinal } })
      expect(next).toMatchObject({ is: 'written', entry: { ordinal: result.nextOrdinal, at: 31, event: asked.event } })
      expect(store.events('owner')).toHaveLength(1)
    },
  )

  it.each(types)('retains actual %s SQL rollback/classification and an independent next attempt', async (type) => {
    const asked = input(type)
    database.exec(`CREATE TRIGGER fictional_question_row_failure BEFORE INSERT ON events
      WHEN NEW.type = '${type}'
      BEGIN SELECT RAISE(ABORT, 'fictional question row failure'); END`)
    const commands = createSqliteWorkCommands(store, () => 32)
    const result = await commands.recordQuestionRow(asked)
    expect(result).toMatchObject({ is: 'failed', nextOrdinal: 8, boundary: 'record',
      cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' },
    })
    expect(store.events('owner')).toEqual([])
    database.exec('DROP TRIGGER fictional_question_row_failure')
    expect(await commands.recordQuestionRow({ ...asked, owner: { ...asked.owner, minimumOrdinal: result.nextOrdinal } }))
      .toMatchObject({ is: 'written', entry: { ordinal: 8, at: 32 } })
    expect(store.events('owner')).toHaveLength(1)
  })

  it('commits question and routing separately and retains the question prefix when routing fails', async () => {
    const commits: string[][] = []
    const stop = store.onCommitted((change) => {
      if (!change.resync && change.rows.length > 0) commits.push(change.rows.map((row) => row.rowType))
    })
    let at = 40
    const now = vi.fn(() => at++)
    const commands = createSqliteWorkCommands(store, now)
    try {
      const asked = await commands.recordQuestionRow(input('question_asked'))
      expect(asked).toMatchObject({ is: 'written', nextOrdinal: 8, entry: { at: 40 } })
      expect(commits).toEqual([['question_asked']])
      expect(store.events('owner').map((row) => row.event.type)).toEqual(['question_asked'])
      expect(now).toHaveBeenCalledTimes(1)
      database.exec(`CREATE TRIGGER fictional_question_routing_failure BEFORE INSERT ON events
        WHEN NEW.type = 'request_routed'
        BEGIN SELECT RAISE(ABORT, 'fictional question routing failure'); END`)
      const failed = await commands.recordQuestionRow(input('request_routed', asked.nextOrdinal))
      expect(failed).toMatchObject({ is: 'failed', nextOrdinal: 9, boundary: 'record',
        cause: { code: 'SQLITE_CONSTRAINT_TRIGGER' },
      })
      expect(commits).toEqual([['question_asked']])
      expect(store.questionsRaisedIn('owner').get('req_fictional')?.prompt).toBe('Which fictional note should be checked?')
      expect(store.events('owner').map((row) => row.event.type)).toEqual(['question_asked'])
      database.exec('DROP TRIGGER fictional_question_routing_failure')
      expect(await commands.recordQuestionRow(input('request_routed', failed.nextOrdinal)))
        .toMatchObject({ is: 'written', nextOrdinal: 10, entry: { ordinal: 9, at: 42 } })
      expect(commits).toEqual([['question_asked'], ['request_routed']])
      expect(now).toHaveBeenCalledTimes(3)
      expect(store.routedRequestsOf('owner').find((row) => row.requestId === 'req_fictional'))
        .toMatchObject({ went: { is: 'the-parent', to: 'the-parent' }, parent: 'parent' })
    } finally { stop() }
  })
})
