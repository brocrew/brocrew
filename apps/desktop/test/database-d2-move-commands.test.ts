import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { RecordMovedRequestInput } from '../src/main/database/work'
import { createSqliteMoveCommands } from '../src/main/database/sqlite/work/move-request'
import { DO_IT_HERE, MOVE_IT, MOVE_WORDS } from '../src/shared/move-request'
import type { MoveOffer } from '../src/shared/move-contracts'
import type { TranscriptEvent } from '../src/shared/conversation-events'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const PERSON = { who: 'a-person' as const }
const SOURCE = 'source'
const TARGET = 'target'
const REQUEST = 'req_move'
const WORDS = 'Please read the fictional notes.'

describe('move commands through the async database interface', () => {
  let database: AppDatabase
  let store: SessionStore
  let commands: ReturnType<typeof createSqliteMoveCommands>
  let offer: MoveOffer

  function append(sessionId: string, event: TranscriptEvent): void {
    store.append(sessionId, store.nextOrdinal(sessionId), event, 10)
  }

  function input(more: Partial<RecordMovedRequestInput> = {}): RecordMovedRequestInput {
    return {
      source: SOURCE,
      requestId: REQUEST,
      offer,
      sourceName: 'Source',
      attachments: [],
      by: PERSON,
      at: 20,
      ...more,
    }
  }

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    for (const id of [SOURCE, TARGET])
      store.create({ id, provider: 'claude', cwd: '/fictional', approvalMode: 'ask', profileId: id })
    append(SOURCE, { type: 'user_turn', text: WORDS })
    offer = { destination: TARGET, destinationName: 'Target', sourceOrdinal: 0 }
    append(SOURCE, {
      type: 'question_asked',
      requestId: REQUEST,
      move: offer,
      prompt: 'Continue there?',
      questions: [
        {
          id: 'answer',
          prompt: 'Continue there?',
          options: [{ label: MOVE_IT }, { label: DO_IT_HERE }],
        },
      ],
    })
    append(SOURCE, { type: 'request_routed', requestId: REQUEST, to: 'a-person' })
    let nextAt = 30
    commands = createSqliteMoveCommands(store, () => nextAt++)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (database.open) database.close()
  })

  it('acknowledges one commit with the destination queue before the source decision', async () => {
    const commits: string[][] = []
    const stop = store.onCommitted((change) => {
      if (!change.resync) commits.push(change.rows.map((row) => row.rowType))
    })
    try {
      const recorded = await commands.recordMovedRequest(input())
      expect(commits).toEqual([['message_queued', 'user_decision']])
      expect(recorded.entries.map((entry) => [entry.sessionId, entry.event.type])).toEqual([
        [TARGET, 'message_queued'],
        [SOURCE, 'user_decision'],
      ])
      expect(recorded.queued).toMatchObject({ text: WORDS, forItsNextStart: true })
      expect(store.messagesWaitingIn(TARGET).map((one) => one.text)).toEqual([WORDS])
      expect(store.theDecisionOn(SOURCE, REQUEST)?.movedTo).toEqual(recorded.receipt)
      expect(structuredClone(recorded)).toEqual(recorded)
    } finally {
      stop()
    }
  })

  it('returns the same receipt to concurrent acceptance and a later renamed retry', async () => {
    const [first, second] = await Promise.all([
      commands.recordMovedRequest(input()),
      commands.recordMovedRequest(input({ destinationTitle: 'Renamed' })),
    ])
    const third = await commands.recordMovedRequest(input({ destinationTitle: 'Renamed again' }))
    expect(second).toEqual({ receipt: first.receipt, entries: [], queued: null })
    expect(third).toEqual(second)
    expect(store.messagesWaitingIn(TARGET)).toHaveLength(1)
    expect(store.events(SOURCE).filter((one) => one.event.type === 'user_decision')).toHaveLength(1)
  })

  it('rolls back the first append and publishes no commit when the source decision fails', async () => {
    database.exec(`CREATE TRIGGER fictional_move_failure BEFORE INSERT ON events
      WHEN NEW.type = 'user_decision' AND NEW.session_id = 'source'
      BEGIN SELECT RAISE(ABORT, 'fictional source append failure'); END`)
    const committed = vi.fn()
    const stop = store.onCommitted(committed)
    try {
      await expect(commands.recordMovedRequest(input())).rejects.toThrow(
        'fictional source append failure',
      )
      expect(store.messagesWaitingIn(TARGET)).toEqual([])
      expect(store.theDecisionOn(SOURCE, REQUEST)).toBeNull()
      expect(committed).not.toHaveBeenCalled()
      database.exec('DROP TRIGGER fictional_move_failure')
      const recorded = await commands.recordMovedRequest(input())
      expect(store.theDecisionOn(SOURCE, REQUEST)?.movedTo).toEqual(recorded.receipt)
      expect(store.messagesWaitingIn(TARGET)).toHaveLength(1)
    } finally {
      stop()
    }
  })

  it('keeps attachments, the title override and the immediate-handover default distinct', async () => {
    const attachments = [{ path: '/fictional/notes.md', kind: 'file' as const, outsideCwd: false }]
    const recorded = await commands.recordMovedRequest(
      input({ attachments, forNextStart: false, destinationTitle: 'Destination ] notes)' }),
    )
    expect(recorded.queued?.attachments).toEqual(attachments)
    expect(recorded.queued).not.toHaveProperty('forItsNextStart')
    expect(recorded.receipt.destinationLink).toContain('Destination \\] notes\\)')
    expect(store.theDecisionOn(SOURCE, REQUEST)?.movedTo).toEqual(recorded.receipt)
  })

  it('rejects the existing actor, binding and closed-question failures without writing', async () => {
    await expect(
      commands.recordMovedRequest(input({ by: { who: 'an-agent', agent: SOURCE } })),
    ).rejects.toThrow(MOVE_WORDS.personOnly)
    await expect(
      commands.recordMovedRequest(input({ offer: { ...offer, destination: SOURCE } })),
    ).rejects.toThrow(MOVE_WORDS.ended)
    append(SOURCE, { type: 'user_decision', requestId: REQUEST, outcome: 'rejected', by: PERSON })
    await expect(commands.recordMovedRequest(input())).rejects.toThrow(MOVE_WORDS.ended)
    expect(store.messagesWaitingIn(TARGET)).toEqual([])
  })

  it('does not substitute another row for a missing original ordinal', async () => {
    const missing = createSqliteMoveCommands({ ...store, eventsFrom: () => [] })
    await expect(missing.recordMovedRequest(input())).rejects.toThrow(MOVE_WORDS.noOriginal)
    expect(store.theDecisionOn(SOURCE, REQUEST)).toBeNull()
    expect(store.messagesWaitingIn(TARGET)).toEqual([])
  })

  it('retains stable-turn offers alongside the legacy ordinal form', async () => {
    const turn = store.theOpenTurn(SOURCE)!.id
    const stableOffer = { destination: TARGET, destinationName: 'Target', sourceTurnId: turn }
    append(SOURCE, {
      type: 'question_asked',
      requestId: 'req_stable_move',
      move: stableOffer,
      prompt: 'Continue there?',
      questions: [{ id: 'answer', prompt: 'Continue there?', options: [] }],
    })
    append(SOURCE, { type: 'request_routed', requestId: 'req_stable_move', to: 'a-person' })
    expect(await commands.originalMoveRequest({ sessionId: SOURCE, turn })).toMatchObject({
      ordinal: 0,
      event: { text: WORDS },
    })
    const moved = await commands.recordMovedRequest(
      input({ requestId: 'req_stable_move', offer: stableOffer }),
    )
    expect(moved.queued?.text).toBe(WORDS)
  })

  it('reads a coherent original while retaining absent, attributed and exact-ordinal meanings', async () => {
    expect(await commands.originalMoveRequest({ sessionId: SOURCE })).toMatchObject({
      ordinal: 0,
      event: { type: 'user_turn', text: WORDS },
    })
    expect(await commands.originalMoveRequest({ sessionId: SOURCE, turn: 1 })).toBeNull()
    expect(await commands.originalMoveRequest({ sessionId: 'missing' })).toBeNull()
    append(SOURCE, { type: 'user_turn', text: 'The app said this.', attribution: 'app_authored' })
    expect(await commands.originalMoveRequest({ sessionId: SOURCE })).toBeNull()
    expect(await commands.originalMoveRequest({ sessionId: SOURCE, turn: 0 })).toMatchObject({
      event: { text: WORDS },
    })
  })

  it('rejects failed coherent reads as Promises', async () => {
    const failed = createSqliteMoveCommands({
      ...store,
      recordedOne: () => {
        throw new Error('fictional read failure')
      },
    })
    await expect(failed.originalMoveRequest({ sessionId: SOURCE })).rejects.toThrow(
      'fictional read failure',
    )
  })

  it.each([
    { failed: TARGET, anySinkAlive: true, lookedUp: [TARGET] },
    { failed: TARGET, anySinkAlive: false, lookedUp: [TARGET] },
    { failed: SOURCE, anySinkAlive: true, lookedUp: [TARGET, SOURCE] },
  ])('stops move publication projection at $failed without losing either committed row (alive=$anySinkAlive)', async ({ failed, anySinkAlive, lookedUp }) => {
    const cause = new Error(`fictional ${failed} projection failure`)
    const realRead = store.recordedOne.bind(store)
    const reads: string[] = []
    vi.spyOn(store, 'recordedOne').mockImplementation((id) => {
      if (!database.inTransaction) {
        reads.push(id)
        expect(store.messagesWaitingIn(TARGET)).toHaveLength(1)
        expect(store.theDecisionOn(SOURCE, REQUEST)?.movedTo).toBeDefined()
        if (id === failed) throw cause
      }
      return realRead(id)
    })
    const recorded = await commands.recordMovedRequest(input({ recordedWindows: [
      { conversation: TARGET, mapPresent: true, anySinkAlive },
      { conversation: SOURCE, mapPresent: true, anySinkAlive: true },
    ] }))
    expect(reads).toEqual(lookedUp)
    expect(recorded.entries.map((entry) => entry.event.type)).toEqual(['message_queued', 'user_decision'])
    expect(recorded.entries.map((entry) => entry.at)).toEqual([20, 20])
    const failedAt = failed === TARGET ? 0 : 1
    const failure = recorded.entries[failedAt]!.recordedWindow
    expect(failure).toEqual({ is: 'failed', cause })
    if (failure?.is !== 'failed') throw new Error('the failed provider read was not retained')
    expect(failure.cause).toBe(cause)
    if (failedAt === 0) expect(recorded.entries[1]).not.toHaveProperty('recordedWindow')
    else expect(recorded.entries[0]!.recordedWindow).toEqual({ is: 'ready', provider: 'claude' })
    expect(store.messagesWaitingIn(TARGET)).toHaveLength(1)
    expect(store.theDecisionOn(SOURCE, REQUEST)?.movedTo).toEqual(recorded.receipt)
  })

  it.each([{ recordedWindows: [] }, { recordedWindows: [
    { conversation: TARGET, mapPresent: false, anySinkAlive: true },
    { conversation: SOURCE, mapPresent: false, anySinkAlive: true },
  ] }])('does not project unwatched or explicitly absent move maps', async ({ recordedWindows }) => {
    const realRead = store.recordedOne.bind(store)
    const reads: string[] = []
    vi.spyOn(store, 'recordedOne').mockImplementation((id) => {
      if (!database.inTransaction) reads.push(id)
      return realRead(id)
    })
    const recorded = await commands.recordMovedRequest(input({ recordedWindows }))
    expect(reads).toEqual([])
    expect(recorded.entries).toHaveLength(2)
    expect(recorded.entries.every((entry) => entry.recordedWindow === undefined)).toBe(true)
  })

  it('does not prepare move projection facts when its original two-row transaction fails', async () => {
    const realRead = store.recordedOne.bind(store)
    const reads: string[] = []
    vi.spyOn(store, 'recordedOne').mockImplementation((id) => {
      if (!database.inTransaction) reads.push(id)
      return realRead(id)
    })
    database.exec(`CREATE TRIGGER fictional_move_projection_failure BEFORE INSERT ON events
      WHEN NEW.type = 'user_decision' AND NEW.session_id = 'source'
      BEGIN SELECT RAISE(ABORT, 'fictional move projection write failure'); END`)
    await expect(commands.recordMovedRequest(input({ recordedWindows: [
      { conversation: TARGET, mapPresent: true, anySinkAlive: true },
      { conversation: SOURCE, mapPresent: true, anySinkAlive: true },
    ] }))).rejects.toMatchObject({ code: 'SQLITE_CONSTRAINT_TRIGGER' })
    expect(reads).toEqual([])
    expect(store.messagesWaitingIn(TARGET)).toEqual([])
    expect(store.theDecisionOn(SOURCE, REQUEST)).toBeNull()
  })

  it('does not repeat projections or the durable move on an idempotent approval after projection failure', async () => {
    const cause = new Error('fictional first move projection failure')
    const realRead = store.recordedOne.bind(store)
    const reads: string[] = []
    vi.spyOn(store, 'recordedOne').mockImplementation((id) => {
      if (!database.inTransaction) { reads.push(id); throw cause }
      return realRead(id)
    })
    const asked = input({ recordedWindows: [
      { conversation: TARGET, mapPresent: true, anySinkAlive: true },
      { conversation: SOURCE, mapPresent: true, anySinkAlive: true },
    ] })
    const first = await commands.recordMovedRequest(asked)
    expect(reads).toEqual([TARGET])
    reads.length = 0
    expect(await commands.recordMovedRequest(asked)).toEqual({ receipt: first.receipt, entries: [], queued: null })
    expect(reads).toEqual([])
    expect(store.messagesWaitingIn(TARGET)).toHaveLength(1)
    expect(store.events(SOURCE).filter((row) => row.event.type === 'user_decision')).toHaveLength(1)
  })

  it('retains the original move read and explicit approval timestamp without sampling the factory clock', async () => {
    const now = vi.fn(() => { throw new Error('the approval has its own explicit time') })
    const same = createSqliteMoveCommands(store, now)
    expect(await same.originalMoveRequest({ sessionId: SOURCE })).toMatchObject({ event: { text: WORDS } })
    const recorded = await same.recordMovedRequest(input({ at: 27 }))
    expect(recorded.entries.map((entry) => entry.at)).toEqual([27, 27])
    expect(now).not.toHaveBeenCalled()
  })

  it('ends the moved queue durably at the greater ordinal before acknowledging handover', async () => {
    const recorded = await commands.recordMovedRequest(input())
    const entry = await commands.recordMoveHandover({
      sessionId: TARGET,
      minimumOrdinal: 17,
      event: {
        type: 'message_unqueued',
        messageId: recorded.receipt.messageId,
        reason: 'handover',
        text: WORDS,
      },
    })
    expect(entry.ordinal).toBe(17)
    expect(store.messagesWaitingIn(TARGET)).toEqual([])
    expect(store.events(TARGET).at(-1)).toEqual({ ordinal: 17, at: 30, event: entry.event })
    const next = await commands.recordMoveHandover({
      sessionId: TARGET,
      minimumOrdinal: 0,
      event: { type: 'message_unqueued', messageId: 'another', reason: 'handover', text: WORDS },
    })
    expect(next.ordinal).toBe(18)
  })

  it('leaves the queue waiting and rejects when durable handover fails', async () => {
    const recorded = await commands.recordMovedRequest(input())
    database.exec(`CREATE TRIGGER fictional_handover_failure BEFORE INSERT ON events
      WHEN NEW.type = 'message_unqueued'
      BEGIN SELECT RAISE(ABORT, 'fictional handover failure'); END`)
    await expect(
      commands.recordMoveHandover({
        sessionId: TARGET,
        minimumOrdinal: 0,
        event: { type: 'message_unqueued', messageId: recorded.receipt.messageId, reason: 'handover', text: WORDS },
      }),
    ).rejects.toThrow('fictional handover failure')
    expect(store.messagesWaitingIn(TARGET)).toHaveLength(1)
    expect(store.events(TARGET).some((one) => one.event.type === 'message_unqueued')).toBe(false)
  })
})
