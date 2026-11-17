import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { RecordWorkUpdateInput } from '../src/main/database/work'
import { WorkUpdateFailed } from '../src/main/database/work'
import { createSqliteWorkCommands } from '../src/main/database/sqlite/work'

const observing = (conversation: string, anySinkAlive = true, mapPresent = true) => ({
  conversation, mapPresent, anySinkAlive,
})

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('recorded-window provider projection stays at each original postcommit boundary', () => {
  let database: AppDatabase
  let store: SessionStore
  let commands: ReturnType<typeof createSqliteWorkCommands>
  let input: RecordWorkUpdateInput
  let piece: string

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    for (const id of ['owner', 'passer', 'giver'])
      store.create({ id, provider: 'claude', cwd: '/fictional', approvalMode: 'ask', profileId: id })
    piece = store.rootOf('owner')!.piece
    commands = createSqliteWorkCommands(store, () => 20)
    input = {
      owner: { conversation: 'owner', minimumOrdinal: 0, deferOrdinary: false, state: 'stopped' },
      title: { type: 'work_retitled', piece, title: 'Fictional title', by: 'giver' },
      status: { type: 'work_status_set', piece, line: 'Fictional status', by: 'giver' },
      resources: [{ piece, role: 'input', title: 'fictional.md', summary: null, name: 'fictional.md',
        sha256: 'a'.repeat(64), bytes: 0, addedBy: 'giver' }],
      rebrief: { type: 'work_rebriefed', piece, brief: 'Fictional brief', by: 'giver' },
      close: null,
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  it.each(['live', 'stopped'] as const)('does no provider lookup for a %s ledger outside the captured recorded-window IDs', async (state) => {
    const read = vi.spyOn(store, 'recordedOne').mockImplementation(() => {
      throw new Error('an unwatched ledger must not read its provider')
    })
    const result = await commands.recordWorkUpdate({ ...input, owner: { ...input.owner, state } })
    expect(read).not.toHaveBeenCalled()
    expect(result.publications.flatMap((row) => row.is === 'written' ? [row.entry] : []))
      .toHaveLength(3)
    expect(result.publications.every((row) => row.is !== 'written' || row.entry.recordedWindow === undefined)).toBe(true)
  })

  it('reads the provider after each watched row commits, before the next cut, without caching it', async () => {
    const realRead = store.recordedOne.bind(store)
    const cuts: { types: string[]; resources: number }[] = []
    const read = vi.spyOn(store, 'recordedOne').mockImplementation((id) => {
      cuts.push({ types: store.events('owner').map((row) => row.event.type), resources: store.resourcesOf(piece).length })
      const row = realRead(id)
      return row === null ? null : { ...row, provider: cuts.length === 2 ? 'codex' : 'claude' }
    })
    const result = await commands.recordWorkUpdate({ ...input, recordedWindows: [observing('owner')] })
    expect(read).toHaveBeenCalledTimes(3)
    expect(cuts).toEqual([
      { types: ['work_retitled'], resources: 0 },
      { types: ['work_retitled', 'work_status_set'], resources: 0 },
      { types: ['work_retitled', 'work_status_set', 'work_rebriefed'], resources: 1 },
    ])
    expect(result.publications.flatMap((row) => row.is === 'written' ? [row.entry.recordedWindow] : []))
      .toEqual([
        { is: 'ready', provider: 'claude' }, { is: 'ready', provider: 'codex' },
        { is: 'ready', provider: 'claude' },
      ])
  })

  it('does no lookup for an explicitly absent map even when its record is named', async () => {
    const read = vi.spyOn(store, 'recordedOne')
    const result = await commands.recordWorkUpdate({ ...input,
      recordedWindows: [observing('owner', true, false)],
    })
    expect(read).not.toHaveBeenCalled()
    expect(result.publications.map((row) => row.is)).toEqual(['written', 'written', 'written'])
  })

  it('preserves the first read for an empty/dead map, retires later rows and resets only on a new invocation', async () => {
    const read = vi.spyOn(store, 'recordedOne')
    const captured = { ...input, recordedWindows: [observing('owner', false)] }
    const result = await commands.recordWorkUpdate(captured)
    expect(read).toHaveBeenCalledTimes(1)
    expect(result.publications.flatMap((row) => row.is === 'written' ? [row.entry.recordedWindow] : []))
      .toEqual([{ is: 'ready', provider: 'claude' }, undefined, undefined])
    expect(store.events('owner').map((row) => row.event.type))
      .toEqual(['work_retitled', 'work_status_set', 'work_rebriefed'])
    // A new operation gets its own newly captured map-present fact, not a retained provider value.
    await commands.recordWorkUpdate({ ...captured, status: null, rebrief: null, resources: [] })
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('stops an ordinary stopped update after its committed row when the conditional provider read fails', async () => {
    const cause = new Error('fictional stopped provider read failure')
    const read = vi.spyOn(store, 'recordedOne').mockImplementation(() => { throw cause })
    let failed: unknown
    try { await commands.recordWorkUpdate({ ...input, recordedWindows: [observing('owner')] }) }
    catch (error) { failed = error }
    expect(failed).toBeInstanceOf(WorkUpdateFailed)
    if (!(failed instanceof WorkUpdateFailed)) throw new Error('the stopped projection unexpectedly succeeded')
    expect(failed.boundary).toBe('projection')
    expect(failed.cause).toBe(cause)
    expect(failed.progress.publications).toMatchObject([
      { is: 'written', entry: { event: { type: 'work_retitled' }, recordedWindow: { is: 'failed', cause } } },
    ])
    expect(store.events('owner').map((row) => row.event.type)).toEqual(['work_retitled'])
    expect(store.resourcesOf(piece)).toEqual([])
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('does not query metadata or create a projection fact for a failed write', async () => {
    database.exec(`CREATE TRIGGER fictional_title_failure BEFORE INSERT ON events
      WHEN NEW.type = 'work_retitled'
      BEGIN SELECT RAISE(ABORT, 'fictional title failure'); END`)
    const read = vi.spyOn(store, 'recordedOne')
    const result = await commands.recordWorkUpdate({ ...input, recordedWindows: [observing('owner')],
      status: null, rebrief: null, resources: [],
    })
    expect(read).not.toHaveBeenCalled()
    expect(result.publications).toMatchObject([{ is: 'write-failed' }])
    expect(store.events('owner')).toEqual([])
  })

  it('retains the whole close/copy commit and prepares later projections after an earlier projection fails', async () => {
    store.append('passer', 0, { type: 'question_asked', requestId: 'copy', prompt: 'Fictional copy?',
      questions: [{ id: 'answer', prompt: 'Fictional copy?', options: [] }],
    }, 1)
    store.append('passer', 1, { type: 'request_routed', requestId: 'copy', to: 'a-person' }, 2)
    const realRead = store.recordedOne.bind(store)
    const cause = new Error('fictional close projection failure')
    const read = vi.spyOn(store, 'recordedOne').mockImplementation((id) => {
      expect(store.events('owner').map((row) => row.event.type)).toContain('work_closed')
      expect(store.routedRequestsOf('passer')[0]?.state).toBe('work-closed')
      if (id === 'owner') throw cause
      return realRead(id)
    })
    const result = await commands.recordWorkUpdate({ ...input, title: null, status: null,
      resources: [], rebrief: null, recordedWindows: [observing('owner'), observing('passer')],
      close: { event: { type: 'work_closed', piece, by: 'giver' }, copies: [
        { conversation: 'passer', minimumOrdinal: 2, requestId: 'copy' },
      ] },
    })
    expect(result.closed).not.toBeNull()
    expect(result.publications.flatMap((row) => row.is === 'written' ? [row.entry.recordedWindow] : []))
      .toEqual([{ is: 'failed', cause }, { is: 'ready', provider: 'claude' }])
    expect(read.mock.calls.map(([id]) => id)).toEqual(['owner', 'passer'])
  })

  it('keeps a failed dead-map lookup eligible, then retires only after a later successful copy projection', async () => {
    const copies = ['first', 'second', 'third'].map((requestId, index) => {
      store.append('passer', index * 2, { type: 'question_asked', requestId, prompt: requestId,
        questions: [{ id: 'answer', prompt: requestId, options: [] }],
      }, 1)
      store.append('passer', index * 2 + 1, { type: 'request_routed', requestId, to: 'a-person' }, 2)
      return { requestId, target: { conversation: 'passer', minimumOrdinal: 6 } }
    })
    const cause = new Error('fictional first copy projection failure')
    const realRead = store.recordedOne.bind(store)
    const read = vi.spyOn(store, 'recordedOne')
      .mockImplementationOnce(() => { throw cause })
      .mockImplementation(realRead)
    const entries = await commands.recordPieceEnding({
      owner: { conversation: 'owner', minimumOrdinal: 0 },
      event: { type: 'work_closed', piece, by: 'giver' }, ending: 'work-closed', copies,
      recordedWindows: [observing('passer', false)],
    })
    expect(entries.map((entry) => entry.recordedWindow)).toEqual([
      undefined, { is: 'failed', cause }, { is: 'ready', provider: 'claude' }, undefined,
    ])
    expect(read.mock.calls.map(([id]) => id)).toEqual(['passer', 'passer'])
    expect(store.routedRequestsOf('passer').map((row) => row.state))
      .toEqual(['work-closed', 'work-closed', 'work-closed'])
    expect(store.events('owner').map((row) => row.event.type)).toEqual(['work_closed'])
  })

  it.each(['approval', 'settlement'] as const)('keeps the MCP %s committed when its postcommit provider read fails', async (operation) => {
    store.append('owner', 0, {
      type: 'mcp_server_requested', requestId: 'msreq_projection', name: 'fictional-notes',
      url: 'http://localhost:8765/mcp', reaches: 'Read fictional notes.',
      whoGetsIt: 'only-these-agents', agents: ['owner'], requestedBy: 'owner',
    }, 1)
    const waiting = store.mcpServerRequestsWaiting()[0]!
    const cause = new Error('fictional MCP projection failure')
    const read = vi.spyOn(store, 'recordedOne').mockImplementation(() => {
      expect(store.mcpServerRequestsWaiting()).toEqual([])
      throw cause
    })
    const result = operation === 'approval'
      ? await commands.recordMcpApproval({ waiting, offered: ['read_notes'], by: { who: 'a-person' },
          asker: { is: 'ready', minimumOrdinal: 1 }, recordedWindows: [observing('owner')] })
      : await commands.recordMcpSettlement({ waiting, ending: 'refused', by: { who: 'a-person' }, said: {},
          asker: { is: 'ready', minimumOrdinal: 1 }, recordedWindows: [observing('owner')] })
    expect(result.is).toBe(operation === 'approval' ? 'approved' : 'settled')
    if (result.is !== 'approved' && result.is !== 'settled') throw new Error('fictional settlement failed')
    expect(result.entry.recordedWindow).toEqual({ is: 'failed', cause })
    expect(store.mcpServerRequestsWaiting()).toEqual([])
    expect(store.externalMcpServers()).toHaveLength(operation === 'approval' ? 1 : 0)
    expect(store.externalMcpServersFor('owner')).toHaveLength(operation === 'approval' ? 1 : 0)
    expect(read).toHaveBeenCalledTimes(1)
  })
})
