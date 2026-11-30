import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { fixtureDatabase, fixtureFolder } from './lib/host-fixture'

/**
 * Card 359: whether a held notice is still pending, sent or gone is read from the newest queue row
 * for its id. The read walks the fold index (pinned with the other fold reads in
 * the-folds-read-through-their-own-index), so a long conversation's content rows are not visited,
 * and it answers as it did when it walked every event.
 */
let folder: string
let db: AppDatabase
let store: SessionStore

beforeEach(() => {
  folder = fixtureFolder('fictional-queue-row-')
  db = fixtureDatabase(folder)
  store = createSessionStore(db, () => 1)
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

const OWED = 'an-answer-is-still-owed'
const FAILED = 'a-provider-turn-failed'
const WAIT = 'a-work-wait-needs-attention'

function ledger(session: string) {
  let at = 0
  const ordinals = new Map<number, number>()
  const row = (type: string, payload: unknown, generation = 1, turn: string | null = null) => {
    const ordinal = ordinals.get(generation) ?? 0
    ordinals.set(generation, ordinal + 1)
    db.prepare(
      'INSERT INTO events (id, session_id, generation, ordinal, type, payload, turn_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      `${session}-${String(at)}`,
      session,
      generation,
      ordinal,
      type,
      typeof payload === 'string' ? payload : JSON.stringify(payload),
      turn,
      at++,
    )
    return ordinal
  }
  const content = (count: number) => {
    for (let i = 0; i < count; i++) row('assistant_message', { text: `fictional ${String(i)}` })
  }
  const turn = (id: string, open: boolean, text: string, appNotice: string) => {
    const ordinal = ordinals.get(1) ?? 0
    db.prepare(
      'INSERT INTO turn (id, session_id, generation, ordinal, prompt, opened_at, closed_at, end_reason) VALUES (?, ?, 1, ?, ?, 0, ?, ?)',
    ).run(id, session, ordinal, text, open ? null : 1, open ? null : 'completed')
    row('user_turn', { type: 'user_turn', text, appNotice }, 1, id)
  }
  const queued = (messageId: string, text: string, appNotice?: string, generation = 1) =>
    row(
      'message_queued',
      { type: 'message_queued', messageId, kind: 'notice', text, appNotice },
      generation,
    )
  const unqueued = (messageId: string, reason: string, text: string, appNotice?: string) =>
    row('message_unqueued', { type: 'message_unqueued', messageId, reason, text, appNotice })
  return { row, content, turn, queued, unqueued }
}

function fill(session: string) {
  db.prepare(
    "INSERT INTO provider_session (id, provider, cwd, status, created_at, updated_at) VALUES (?, 'claude', '/', 'idle', 0, 0)",
  ).run(session)
  const l = ledger(session)
  l.queued('old', 'from an earlier life', OWED, 0)
  // The newer generation decides, even where an older one ran to a higher ordinal.
  db.prepare(
    "INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at) VALUES (?, ?, 0, 9999, 'message_unqueued', ?, 0)",
  ).run(
    `${session}-reborn-ended`,
    session,
    JSON.stringify({ type: 'message_unqueued', messageId: 'reborn', reason: 'cancelled' }),
  )
  l.queued('reborn', 'queued again in this life', OWED)
  l.content(40)
  l.queued('sent', 'hello', OWED)
  l.content(5)
  l.unqueued('sent', 'sent', 'hello', OWED)
  l.turn(`${session}-t1`, false, 'hello', OWED)
  l.content(40)
  l.queued('running', 'still going', OWED)
  l.unqueued('running', 'sent', 'still going', OWED)
  l.turn(`${session}-t2`, true, 'still going', OWED)
  l.queued('old-failed', 'failed long ago', FAILED, 0)
  l.queued('failed-sent', 'a turn failed', FAILED)
  l.unqueued('failed-sent', 'sent', 'a turn failed', FAILED)
  l.turn(`${session}-t3`, false, 'a turn failed', FAILED)
  l.queued('wait-sent', 'a wait needs you', WAIT)
  l.unqueued('wait-sent', 'sent', 'a wait needs you', WAIT)
  l.turn(`${session}-t4`, true, 'a wait needs you', WAIT)
  l.content(10)
  l.queued('retracted', 'never mind', FAILED)
  l.unqueued('retracted', 'retracted', 'never mind', FAILED)
  l.queued('again', 'first', OWED)
  l.unqueued('again', 'retracted', 'first', OWED)
  l.content(10)
  l.queued('again', 'second', OWED)
  l.queued('waiting', 'not yet', OWED)
  l.queued('elsewhere', 'sent where no turn took it', OWED)
  l.unqueued('elsewhere', 'sent', 'sent where no turn took it', OWED)
  l.content(40)
  return l
}

it('answers from the newest queue row for the id, across generations and content rows', () => {
  fill('conv')
  fill('other').queued('waiting-only-elsewhere', 'x', OWED)
  const progress = (id: string) => store.queuedPromptProgress('conv', id, OWED)
  expect(progress('nobody-queued-this')).toBe('missing')
  expect(progress('waiting-only-elsewhere')).toBe('missing')
  expect(progress('old')).toBe('pending')
  expect(progress('reborn')).toBe('pending')
  expect(progress('sent')).toBe('turn-ended')
  expect(progress('running')).toBe('running')
  expect(progress('again')).toBe('pending')
  expect(progress('waiting')).toBe('pending')
  expect(progress('elsewhere')).toBe('not-delivered')
  expect(progress('retracted')).toBe('not-delivered')
  // The two other doors read the same row: a found, an old and a missing id for each.
  expect(store.providerFailureNoticeProgress('conv', 'failed-sent')).toBe('turn-ended')
  expect(store.providerFailureNoticeProgress('conv', 'old-failed')).toBe('pending')
  expect(store.providerFailureNoticeProgress('conv', 'retracted')).toBe('retracted')
  expect(store.providerFailureNoticeProgress('conv', 'nobody-queued-this')).toBe('missing')
  expect(store.reconciliationDelivery('conv', 'wait-sent')).toBe('running')
  expect(store.reconciliationDelivery('conv', 'old')).toBe('pending')
  expect(store.reconciliationDelivery('conv', 'nobody-queued-this')).toBe('not-delivered')
  // A torn queue row is newest: only the read that must account for every row stops on it.
  db.prepare(
    "INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at) VALUES ('torn', 'conv', 1, 10000, 'message_unqueued', '{torn', 0)",
  ).run()
  expect(store.providerFailureNoticeProgress('conv', 'retracted')).toBe('not-delivered')
  expect(store.providerFailureNoticeProgress('conv', 'nobody-queued-this')).toBe('not-delivered')
  expect(progress('waiting')).toBe('pending')
  expect(progress('nobody-queued-this')).toBe('missing')
})
