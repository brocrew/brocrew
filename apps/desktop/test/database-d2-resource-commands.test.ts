import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { NewWorkResource, PassedUpQuestionEnding } from '../src/main/database/work'
import { createSqliteWorkResourceCommands } from '../src/main/database/sqlite/work/resources'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('resources, reply and passed-up endings through the async database interface', () => {
  let database: AppDatabase
  let store: SessionStore
  let commands: ReturnType<typeof createSqliteWorkResourceCommands>
  let piece: string
  let copies: PassedUpQuestionEnding[]

  function resource(name: string, bytes = 0): NewWorkResource {
    return {
      piece,
      role: 'made',
      title: name,
      summary: null,
      name,
      sha256: 'a'.repeat(64),
      bytes,
      addedBy: 'owner',
    }
  }

  function reply() {
    return commands.recordWorkReply({
      conversation: 'owner',
      minimumOrdinal: store.nextOrdinal('owner'),
      at: 30,
      resources: [resource('notes.md'), resource('result.html', 20)],
      reply: { type: 'work_replied', piece, outcome: 'done', summary: 'Finished.' },
      resultIndex: 1,
      copies,
    })
  }

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    for (const id of ['owner', 'passer'])
      store.create({ id, provider: 'claude', cwd: '/fictional', approvalMode: 'ask', profileId: id })
    piece = store.rootOf('owner')!.piece
    copies = ['req_first', 'req_second'].map((requestId, index) => {
      store.append('passer', index * 2, {
        type: 'question_asked', requestId, prompt: requestId,
        questions: [{ id: 'answer', prompt: requestId, options: [] }],
      }, 10)
      store.append('passer', index * 2 + 1, {
        type: 'request_routed', requestId, to: 'a-person',
      }, 11)
      return { requestId, target: { conversation: 'passer', minimumOrdinal: 8 } }
    })
    let nextAt = 40
    commands = createSqliteWorkResourceCommands(store, () => nextAt++)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  it('keeps a resource batch in input order with empty-file and nullable metadata intact', async () => {
    const rows = await commands.keepWorkResources({
      resources: [resource('empty.md'), { ...resource('input.md', 12), role: 'input', addedBy: null }],
      at: 20,
    })
    expect(rows.map((row) => [row.name, row.bytes, row.role, row.addedBy, row.summary])).toEqual([
      ['empty.md', 0, 'made', 'owner', null],
      ['input.md', 12, 'input', null, null],
    ])
    expect(store.resourcesOf(piece).map((row) => row.resource).sort()).toEqual(
      rows.map((row) => row.resource).sort(),
    )
  })

  it('rolls back earlier files when a later resource fails', async () => {
    database.exec(`CREATE TRIGGER fictional_resource_failure BEFORE INSERT ON work_resource
      WHEN NEW.name = 'fails.md'
      BEGIN SELECT RAISE(ABORT, 'fictional resource failure'); END`)
    const committed = vi.fn()
    const stop = store.onCommitted(committed)
    try {
      await expect(commands.keepWorkResources({
        resources: [resource('first.md'), resource('fails.md')], at: 20,
      })).rejects.toThrow('fictional resource failure')
      expect(store.resourcesOf(piece)).toEqual([])
      expect(committed).not.toHaveBeenCalled()
    } finally {
      stop()
    }
  })

  it('commits resource ids, main document, reply and every copy together, returning plain entries', async () => {
    const rowTypes: string[][] = []
    const stop = store.onCommitted((change) => {
      if (!change.resync) rowTypes.push(change.rows.map((row) => row.rowType))
    })
    try {
      const recorded = await reply()
      expect(rowTypes).toEqual([[
        'work_replied', 'question_ended_with_its_piece', 'question_ended_with_its_piece',
      ]])
      expect(recorded.entry.event).toMatchObject({
        resources: recorded.resources.map((row) => row.resource),
        resultDocument: recorded.resources[1]!.resource,
      })
      expect(recorded.passedUp.map((entry) => [entry.sessionId, entry.ordinal, entry.at])).toEqual([
        ['passer', 8, 40], ['passer', 9, 41],
      ])
      expect(store.resourcesOf(piece)).toHaveLength(2)
      expect(store.routedRequestsOf('passer').map((request) => request.state)).toEqual([
        'work-replied', 'work-replied',
      ])
      expect(structuredClone(recorded)).toEqual(recorded)
    } finally {
      stop()
    }
  })

  it('rolls back resources, reply and earlier endings if the last copy cannot end', async () => {
    database.exec(`CREATE TRIGGER fictional_copy_failure BEFORE INSERT ON events
      WHEN NEW.type = 'question_ended_with_its_piece'
        AND json_extract(NEW.payload, '$.requestId') = 'req_second'
      BEGIN SELECT RAISE(ABORT, 'fictional copy failure'); END`)
    await expect(reply()).rejects.toThrow('fictional copy failure')
    expect(store.resourcesOf(piece)).toEqual([])
    expect(store.events('owner')).toEqual([])
    expect(store.routedRequestsOf('passer').map((request) => request.state)).toEqual(['open', 'open'])
  })

  it('keeps absent main-document and needs-user-action fields absent on a reply without files', async () => {
    const recorded = await commands.recordWorkReply({
      conversation: 'owner', minimumOrdinal: 0, at: 30, resources: [],
      reply: { type: 'work_replied', piece, outcome: 'done', summary: 'Finished.' },
      resultIndex: -1, copies: [],
    })
    expect(recorded.entry.event).not.toHaveProperty('resultDocument')
    expect(recorded.entry.event).not.toHaveProperty('needsUserAction')
    expect(recorded.entry.event).toMatchObject({ resources: [] })
    expect(store.events('owner')[0]?.event).toEqual(recorded.entry.event)
  })

  it('allocates the reply after a native row that overtook the captured live minimum', async () => {
    store.append('owner', 7, { type: 'work_retitled', piece, title: 'Later', by: 'owner' }, 25)
    const recorded = await commands.recordWorkReply({
      conversation: 'owner', minimumOrdinal: 2, at: 30, resources: [],
      reply: { type: 'work_replied', piece, outcome: 'done', summary: 'Finished.' },
      resultIndex: -1, copies: [],
    })
    expect(recorded.entry.ordinal).toBe(8)
    expect(store.events('owner').map((row) => row.ordinal)).toEqual([7, 8])
  })

  it.each([
    ['work_taken_back', 'work-withdrawn'],
    ['work_closed', 'work-closed'],
  ] as const)('commits %s and its ordered copy endings as one group', async (type, ending) => {
    const entries = await commands.recordPieceEnding({
      owner: { conversation: 'owner', minimumOrdinal: 6 },
      event: { type, piece, by: 'giver' },
      ending, copies,
    })
    expect(entries.map((entry) => [entry.sessionId, entry.ordinal])).toEqual([
      ['owner', 6], ['passer', 8], ['passer', 9],
    ])
    expect(store.routedRequestsOf('passer').map((request) => request.state)).toEqual([ending, ending])
  })

  it.each(['work_closed', 'question_ended_with_its_piece'] as const)(
    'keeps the piece and all copies open when %s cannot be written', async (type) => {
      database.exec(`CREATE TRIGGER fictional_ending_failure BEFORE INSERT ON events
        WHEN NEW.type = '${type}'
        BEGIN SELECT RAISE(ABORT, 'fictional ending failure'); END`)
      await expect(commands.recordPieceEnding({
        owner: { conversation: 'owner', minimumOrdinal: 0 },
        event: { type: 'work_closed', piece, by: 'giver' },
        ending: 'work-closed', copies,
      })).rejects.toThrow('fictional ending failure')
      expect(store.events('owner')).toEqual([])
      expect(store.routedRequestsOf('passer').map((request) => request.state)).toEqual(['open', 'open'])
    },
  )
})
