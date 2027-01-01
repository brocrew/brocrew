import { expect, it, onTestFinished, vi } from 'vitest'
import { PIECES_COVER_INDEX } from '../src/main/db/fold-cover-indexes'
import { createRoutingParentIndex } from '../src/main/db/routing-parent-index'
import { createSessionStore } from '../src/main/db/session-store'
import { rowsUnreadOnce } from '../src/shared/rows-unread'
import { fixtureStoreStatements } from './lib/host-fixture'

/**
 * Which held messages still wait is read from the covering index when the database has one: the
 * rows' ids and endings from the index, and the words of the few that may still wait from their
 * own rows. Every kind of ledger answers as the table read did, in the same order.
 */
type Row = { type: 'message_queued' | 'message_unqueued' | 'status'; payload: object | string }
const queued = (messageId: string, more: object = {}): Row => ({
  type: 'message_queued',
  payload: {
    type: 'message_queued',
    messageId,
    kind: 'work',
    text: `the words ${messageId}`,
    ...more,
  },
})
const ended = (messageId: string, reason = 'sent'): Row => ({
  type: 'message_unqueued',
  payload: { type: 'message_unqueued', messageId, reason },
})
const torn = (type: Row['type']): Row => ({ type, payload: '{' })
// The rows of a long conversation that are not messages: a status row each.
const status = (): Row => ({ type: 'status', payload: { type: 'status', status: 'working' } })

const ledgers: Record<string, { rows: Row[]; waiting: string[]; wordsRead: number }> = {
  'held-and-delivered': {
    rows: [queued('a'), queued('b'), ended('a'), queued('c')],
    waiting: ['b', 'c'],
    wordsRead: 2,
  },
  withdrawn: {
    rows: [queued('a'), ended('a', 'withdrawn'), queued('b')],
    waiting: ['b'],
    wordsRead: 1,
  },
  'nothing-held': { rows: [queued('a'), ended('a')], waiting: [], wordsRead: 0 },
  'queued-again-after-its-ending': {
    rows: [queued('a'), ended('a'), queued('a')],
    waiting: [],
    wordsRead: 2,
  },
  'a-send-in-progress': {
    rows: [queued('a'), queued('a', { sendInProgress: true })],
    waiting: [],
    wordsRead: 2,
  },
  'a-send-given-up': {
    rows: [queued('a'), queued('a', { sendInProgress: false })],
    waiting: ['a'],
    wordsRead: 2,
  },
  'a-torn-ending': {
    rows: [queued('a'), torn('message_unqueued'), queued('b')],
    waiting: ['b'],
    wordsRead: 1,
  },
  'a-torn-held-row': {
    rows: [queued('a'), torn('message_queued'), queued('b')],
    waiting: ['a', 'b'],
    wordsRead: 2,
  },
  'an-ending-naming-another': { rows: [queued('a'), ended('x')], waiting: ['a'], wordsRead: 1 },
  'a-piece-and-its-words': {
    rows: [queued('a', { piece: 'p1', label: 'W1.2', attachments: [], unansweredQuestion: null })],
    waiting: ['a'],
    wordsRead: 1,
  },
  'a-long-ledger-with-few-held': {
    rows: [
      ...Array.from({ length: 300 }, status),
      queued('a'),
      ...Array.from({ length: 300 }, status),
      ended('a'),
      ...Array.from({ length: 300 }, status),
      queued('b'),
      ...Array.from({ length: 300 }, status),
    ],
    waiting: ['b'],
    wordsRead: 1,
  },
  'many-delivered-one-held': {
    rows: [
      ...Array.from({ length: 30 }, (_, n) => [
        queued(`m${String(n)}`),
        ended(`m${String(n)}`),
      ]).flat(),
      queued('last'),
    ],
    waiting: ['last'],
    wordsRead: 1,
  },
}

function aWorld() {
  const { folder, db, store, close } = fixtureStoreStatements('waiting-messages-')
  onTestFinished(close)
  const insert = db.prepare(
    `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
     VALUES (?, ?, 0, ?, ?, ?, ?)`,
  )
  for (const [id, { rows }] of Object.entries(ledgers)) {
    store.create({ id, provider: 'claude', profileId: id, cwd: folder, approvalMode: 'ask' })
    rows.forEach((row, ordinal) => {
      const payload = typeof row.payload === 'string' ? row.payload : JSON.stringify(row.payload)
      insert.run(`${id}-${String(ordinal)}`, id, ordinal, row.type, payload, ordinal + 1)
    })
  }
  return { db, store }
}

const answers = (store: ReturnType<typeof aWorld>['store']) =>
  Object.fromEntries(
    Object.keys(ledgers).map((id) => {
      const unread = rowsUnreadOnce()
      return [
        id,
        {
          held: store.messagesWaitingIn(id, unread),
          skipped: [unread.count, unread.ledgersSkipped],
        },
      ]
    }),
  )
const capped = (store: ReturnType<typeof aWorld>['store']) =>
  [30, 31, 61, 62].map((rows) => {
    const unread = rowsUnreadOnce()
    return {
      held: store
        .messagesWaitingIn('many-delivered-one-held', unread, rows)
        .map((one) => one.messageId),
      skipped: unread.ledgersSkipped,
    }
  })

it('answers as the table read did for every kind of ledger, and reads the words of the few that may wait', () => {
  const { db, store } = aWorld()
  const without = answers(store)
  for (const [id, { waiting }] of Object.entries(ledgers))
    expect(without[id]!.held.map((one) => one.messageId)).toEqual(waiting)
  expect(without['a-torn-held-row']!.skipped).toEqual([1, 0])
  expect(without['a-send-given-up']!.held[0]).toMatchObject({ sendInProgress: false })
  const cappedWithout = capped(createSessionStore(db, () => 1))
  expect(cappedWithout.map((one) => one.held)).toEqual([[], [], ['last'], ['last']])

  createRoutingParentIndex(db)
  const prepared = vi.spyOn(db, 'prepare')
  const withIndex = createSessionStore(db, () => 1)
  const statements = prepared.mock.results.map(
    ({ value }) => value as { source: string; get: (...a: unknown[]) => unknown },
  )
  const light = statements.filter(
    (one) =>
      one.source.includes(`INDEXED BY ${PIECES_COVER_INDEX.name}`) &&
      one.source.includes('$.messageId'),
  )
  const words = statements.filter(
    (one) =>
      one.source.includes('SELECT payload FROM events') &&
      one.source.includes('ordinal = @ordinal'),
  )
  expect(light).toHaveLength(2)
  expect(light.filter((one) => one.source.includes('LIMIT @limit'))).toHaveLength(1)
  expect(words).toHaveLength(1)
  const wordsRead = new Map<string, number>()
  const get = words[0]!.get.bind(words[0])
  vi.spyOn(words[0]!, 'get').mockImplementation((...args: unknown[]) => {
    const session = (args[0] as { session: string }).session
    wordsRead.set(session, (wordsRead.get(session) ?? 0) + 1)
    return get(...args)
  })

  expect(answers(withIndex)).toEqual(without)
  expect(capped(createSessionStore(db, () => 1))).toEqual(cappedWithout)
  expect(Object.fromEntries(wordsRead)).toEqual(
    Object.fromEntries(
      Object.entries(ledgers)
        .filter(([, { wordsRead }]) => wordsRead > 0)
        .map(([id, { wordsRead }]) => [id, wordsRead]),
    ),
  )

  // The messages are found through the kind index, so a long conversation is not walked, and each
  // is looked up by its ordinal in the covering index, so no table row is read for it.
  for (const { source } of light) {
    const bindings = source.includes('LIMIT @limit')
      ? { session: 'a', limit: 100 }
      : { session: 'a' }
    const plan = JSON.stringify(db.prepare(`EXPLAIN QUERY PLAN ${source}`).all(bindings))
    expect(plan).toContain('USING COVERING INDEX events_kind_owner_idx')
    expect(plan).toContain(`USING COVERING INDEX ${PIECES_COVER_INDEX.name}`)
  }
})
