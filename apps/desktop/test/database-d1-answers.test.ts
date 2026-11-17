import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { LedgerAnswers, LedgerTurns } from '../src/main/database/ledger'
import {
  asyncLedgerTurns,
  createSqliteLedgerAnswers,
  createSqliteLedgerTurns,
} from '../src/main/database/sqlite/ledger/answer-history'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe.each(['private', 'writer'] as const)('human answers and turn evidence (%s)', (mode) => {
  let db: AppDatabase
  let previous: SessionStore
  let answers: LedgerAnswers
  let turns: LedgerTurns

  beforeEach(() => {
    db = openDatabase(':memory:')
    applyMigrations(db, migrations)
    previous = createSessionStore(db)
    previous.create({
      id: 'answers',
      provider: 'codex',
      cwd: '/fictional-answers',
      approvalMode: 'ask',
      profileId: 'fictional',
    })
    answers = createSqliteLedgerAnswers(db, previous.theActiveGeneration)
    turns =
      mode === 'writer'
        ? asyncLedgerTurns(previous)
        : createSqliteLedgerTurns(db, previous.theActiveGeneration)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (db.open) db.close()
  })

  it('keeps absent answers, turns, routing and message evidence distinct', async () => {
    expect(await answers.latestHumanAnswers('absent')).toEqual({ latest: null, active: null })
    expect(await answers.humanFinalsInWindow('absent', 0, 5)).toEqual(new Map())
    expect(await answers.threadLeadRows('absent', 'opening')).toEqual([])
    expect(await turns.theOpenTurn('absent')).toBeNull()
    expect(await turns.theNewestTurn('absent')).toBeNull()
    expect(await turns.howATurnEnded('absent', 'missing')).toBeNull()
    expect(await turns.whereItWasRouted('absent', 'missing')).toBeNull()
    expect(await turns.whatBecameOfAMessage('absent', 'missing')).toBe('absent')
    expect(await turns.whatACrashLeftRunning(new Set())).toEqual([])
  })

  it('retains the human prompt and final context while ignoring commentary as a final', async () => {
    previous.append(
      'answers', 0, { type: 'user_turn', text: 'Person question', humanInitiated: true }, 100,
    )
    previous.append(
      'answers', 1, { type: 'assistant_message', text: 'Commentary', phase: 'commentary' }, 101,
    )
    previous.append(
      'answers', 2, { type: 'assistant_message', text: 'Final answer', phase: 'final' }, 102,
    )
    previous.append('answers', 3, { type: 'turn', state: 'completed' }, 103)
    expect(await answers.latestHumanAnswers('answers')).toEqual(
      previous.latestHumanAnswers('answers'),
    )
    expect(await answers.latestHumanAnswers('answers')).toMatchObject({
      latest: {
        promptOrdinal: 0,
        prompt: 'Person question',
        final: { text: 'Final answer', ordinal: 2, at: 102 },
      },
    })
    expect(await answers.humanFinalsInWindow('answers', 0, 3)).toEqual(
      previous.humanFinalsInWindow('answers', 0, 3),
    )
    expect([...(await answers.humanFinalsInWindow('answers', 0, 3)).keys()]).toEqual([2])
  })

  it('retains literal prefix escaping and inclusive lower, exclusive upper lead bounds', async () => {
    const opening = 'literal_%\\'
    previous.append(
      'answers', 0, { type: 'user_turn', text: 'First', sent: `${opening} first` }, 100,
    )
    previous.append('answers', 1, { type: 'turn', state: 'completed' }, 101)
    previous.append(
      'answers', 2, { type: 'user_turn', text: 'Second', sent: 'literal-X second' }, 102,
    )
    const rows = await answers.threadLeadRows('answers', opening, 3, opening, 0)
    expect(rows).toEqual(previous.threadLeadRows?.('answers', opening, 3, opening, 0))
    expect(rows.find((row) => row.ordinal === 0)).toMatchObject({
      handedOver: true,
      sent: `${opening} first`,
    })
    expect(rows.find((row) => row.ordinal === 2)).toMatchObject({ handedOver: true, sent: null })
    const bounded = await answers.threadLeadRows('answers', opening, 2, opening, 1)
    expect(bounded.map((row) => row.ordinal)).toEqual([1])
  })

  it('retains blocked open turns and excludes running conversations from crash evidence', async () => {
    previous.append(
      'answers', 0, { type: 'user_turn', text: 'Open question', humanInitiated: true }, 100,
    )
    previous.append('answers', 1, { type: 'status', state: 'waiting_permission' }, 101)
    expect(await turns.theOpenTurn('answers')).toEqual(previous.theOpenTurn('answers'))
    expect(await turns.theOpenTurn('answers')).toMatchObject({
      generation: 0,
      openedAt: 100,
      blocked: true,
    })
    expect(await turns.whatACrashLeftRunning(new Set())).toEqual(
      previous.whatACrashLeftRunning(new Set()),
    )
    expect(await turns.whatACrashLeftRunning(new Set())).toMatchObject([
      { sessionId: 'answers', status: 'waiting_permission', lastAt: 101 },
    ])
    expect(await turns.whatACrashLeftRunning(new Set(['answers']))).toEqual([])
  })

  it('keeps waiting and sent message evidence in the existing order', async () => {
    const insert = db.prepare(
      `INSERT INTO events (id, session_id, ordinal, type, payload, created_at)
       VALUES (?, 'answers', ?, ?, ?, ?)`,
    )
    insert.run('queued', 0, 'message_queued', '{"messageId":"letter"}', 100)
    expect(await turns.whatBecameOfAMessage('answers', 'letter')).toBe('waiting')
    insert.run('sent', 1, 'message_unqueued', '{"messageId":"letter","reason":"sent"}', 101)
    expect(await turns.whatBecameOfAMessage('answers', 'letter')).toBe('sent')
    expect(await turns.whatBecameOfAMessage('answers', 'letter')).toBe(
      previous.whatBecameOfAMessage('answers', 'letter'),
    )
  })

  it('retains the opening life and closed turn evidence', async () => {
    db.prepare(
      `INSERT INTO events (id, session_id, ordinal, type, payload, created_at)
       VALUES ('launch', 'answers', 0, 'launched', '{"type":"launched"}', 100)`,
    ).run()
    previous.append(
      'answers', 1, { type: 'user_turn', text: 'Question in this life', humanInitiated: true }, 101,
    )
    const turn = await turns.theNewestTurn('answers')
    expect(turn).not.toBeNull()
    if (turn === null) throw new Error('expected the opened turn')
    expect(await turns.aLifeOpenedTheTurn('answers', turn, { generation: 0, launched: 0 })).toBe(true)
    expect(await turns.aLifeOpenedTheTurn('answers', turn, { generation: 1, launched: 0 })).toBe(false)
    previous.append('answers', 2, { type: 'turn', state: 'completed' }, 102)
    expect(await turns.theOpenTurn('answers')).toBeNull()
    expect(await turns.howATurnEnded('answers', turn)).toEqual(previous.howATurnEnded('answers', turn))
    expect(await turns.howATurnEnded('answers', turn)).toMatchObject({
      ending: 'completed', generation: 0,
    })
  })

  it('keeps human and turn reads working without optional planning indexes', async () => {
    db.exec(`
      DROP INDEX IF EXISTS events_human_prompt_idx;
      DROP INDEX IF EXISTS events_human_final_idx;
      DROP INDEX IF EXISTS events_turn_opening_idx;
      DROP INDEX IF EXISTS events_turn_idx;
    `)
    answers = createSqliteLedgerAnswers(db, previous.theActiveGeneration)
    turns = createSqliteLedgerTurns(db, previous.theActiveGeneration)
    previous.append(
      'answers', 0, { type: 'user_turn', text: 'Person question', humanInitiated: true }, 100,
    )
    previous.append(
      'answers', 1, { type: 'assistant_message', text: 'Final answer', phase: 'final' }, 101,
    )
    previous.append('answers', 2, { type: 'turn', state: 'completed' }, 102)
    expect(await answers.latestHumanAnswers('answers')).toEqual(
      previous.latestHumanAnswers('answers'),
    )
    expect(await answers.humanFinalsInWindow('answers', 0, 2)).toEqual(
      previous.humanFinalsInWindow('answers', 0, 2),
    )
    const turn = previous.theNewestTurn('answers')
    if (turn === null) throw new Error('expected the completed turn')
    expect(await turns.howATurnEnded('answers', turn)).toEqual(
      previous.howATurnEnded('answers', turn),
    )
  })

  it('retains nullable routing failure while other native failures reject after close', async () => {
    db.close()
    expect(await turns.whereItWasRouted('answers', 'request')).toBeNull()
    await expect(turns.theOpenTurn('answers')).rejects.toThrow()
    await expect(turns.theNewestTurn('answers')).rejects.toThrow()
    await expect(turns.howATurnEnded('answers', 'turn')).rejects.toThrow()
    await expect(turns.whatBecameOfAMessage('answers', 'letter')).rejects.toThrow()
    await expect(answers.latestHumanAnswers('answers')).rejects.toThrow()
    await expect(answers.humanFinalsInWindow('answers', 0, 5)).rejects.toThrow()
    await expect(answers.threadLeadRows('answers', 'opening')).rejects.toThrow()
  })
})
