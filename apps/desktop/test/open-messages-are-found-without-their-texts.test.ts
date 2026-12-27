import { expect, it, onTestFinished, vi } from 'vitest'
import { createRoutingParentIndex } from '../src/main/db/routing-parent-index'
import { createSessionStore } from '../src/main/db/session-store'
import { fixtureStoreStatements } from './lib/host-fixture'

/**
 * After a start, the messages a previous run left waiting are found from the covering index, and
 * only those that may still wait are read in full. A database without that index is searched in
 * full, as every one was before: both must settle the same messages, in the same order, with the
 * same words, and count the same damaged rows.
 */
interface Row {
  readonly type: string
  /** A string is stored as it is. */
  readonly payload: object | string
  readonly generation?: number
}
interface Ledger {
  readonly status?: 'ended' | 'errored'
  readonly active?: number
  readonly rows: readonly Row[]
}
const queued = (messageId: unknown, more: object = {}): Row => ({
  type: 'message_queued',
  payload: { type: 'message_queued', messageId, kind: 'work', text: `words ${messageId}`, ...more },
})
const ended = (messageId: unknown, reason = 'sent'): Row => ({
  type: 'message_unqueued',
  payload: { type: 'message_unqueued', messageId, reason, text: 'the same words again' },
})
const launched: Row = { type: 'launched', payload: { type: 'launched' } }
const torn = (type: string): Row => ({ type, payload: '{"messageId":"a"' })
const raw = (type: string, payload: string): Row => ({ type, payload })
const failure = {
  kind: 'notice',
  appNotice: 'a-provider-turn-failed',
  providerFailureHolder: 'holder-1',
}
const moved = (requestId: string) => ({
  movedFrom: { sessionId: 'moved-away', name: 'Fern', ordinal: 1, requestId },
})
const decided = (requestId: string, messageId: string, by = 'a-person'): Row => ({
  type: 'user_decision',
  payload: {
    type: 'user_decision',
    requestId,
    by: { who: by },
    movedTo: { sessionId: 'moved-here', messageId },
  },
})

/** Each with the messages that are found, in order. */
const LEDGERS: Record<string, Ledger & { readonly found: readonly unknown[] }> = {
  'nothing-held': { rows: [{ type: 'status', payload: { state: 'idle' } }], found: [] },
  'all-delivered': { rows: [queued('a'), ended('a'), queued('b'), ended('b')], found: [] },
  'some-wait': { rows: [queued('a'), queued('b'), ended('a'), queued('c')], found: ['b', 'c'] },
  'a-send-under-way': { rows: [queued('a', { sendInProgress: true })], found: ['a'] },
  'a-send-that-began-after-waiting': {
    rows: [queued('a'), queued('a', { sendInProgress: true })],
    found: ['a'],
  },
  'a-send-given-up': {
    rows: [queued('a'), queued('a', { sendInProgress: false })],
    found: ['a'],
  },
  'held-again-after-its-ending': { rows: [queued('a'), ended('a'), queued('a')], found: [] },
  'a-failure-notice-held-again': {
    rows: [queued('a', failure), ended('a'), queued('a', failure)],
    found: ['a'],
  },
  'an-ending-before-its-message': { rows: [ended('a'), queued('a')], found: [] },
  'an-ending-naming-another': { rows: [queued('a'), ended('x')], found: ['a'] },
  'for-its-next-start': { rows: [launched, queued('a', { forItsNextStart: true })], found: [] },
  'for-a-start-that-came': {
    rows: [queued('a', { forItsNextStart: true }), launched, queued('b')],
    found: ['a', 'b'],
  },
  'moved-away': { rows: [decided('r1', 'm1'), decided('r2', 'm2', 'an-agent')], found: [] },
  'moved-here': {
    rows: [queued('m1', moved('r1')), queued('m2', moved('r2')), queued('m3', moved('r3'))],
    found: ['m2', 'm3'],
  },
  'a-damaged-message': {
    rows: [queued('a'), torn('message_queued'), queued('b')],
    found: ['a', 'b'],
  },
  'a-damaged-ending': {
    rows: [queued('a'), torn('message_unqueued'), queued('b')],
    found: ['b'],
  },
  'an-id-that-is-a-number': { rows: [queued(7), queued(8), ended(7)], found: [8] },
  'no-id': {
    rows: [
      raw('message_queued', '{"type":"message_queued","text":"nobody"}'),
      queued(null),
      raw('message_queued', '["messageId"]'),
      raw('message_queued', '"words"'),
    ],
    found: [],
  },
  'an-old-row-of-another-shape': {
    rows: [
      raw('message_queued', '{"messageId":"a","text":"no type, no kind"}'),
      raw('message_queued', '{"type":"renamed","messageId":"b","messageId":"c","text":null}'),
      raw('message_queued', '{ "message\\u0049d" : "d", "type" : "message_queued" }'),
      raw('message_unqueued', '{"messageId":"a"}'),
    ],
    found: ['b', 'd'],
  },
  'an-older-generation': {
    active: 2,
    rows: [
      { ...queued('stale'), generation: 1 },
      { ...queued('a'), generation: 2 },
      { ...ended('a'), generation: 1 },
    ],
    found: ['a'],
  },
  'has-ended': { status: 'ended', rows: [queued('a'), torn('message_queued')], found: [] },
  'has-failed': { status: 'errored', rows: [torn('message_unqueued'), queued('a')], found: [] },
}

function settled(ledgers: Record<string, Ledger>, fromTheIndex: boolean) {
  const { folder, db, store: seeding, close } = fixtureStoreStatements('open-messages-')
  onTestFinished(close)
  const insert = db.prepare(
    `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
  const names = Object.keys(ledgers)
  for (const id of names) {
    seeding.create({ id, provider: 'claude', profileId: id, cwd: folder, approvalMode: 'ask' })
    const { status, active } = ledgers[id]!
    if (status !== undefined)
      db.prepare('UPDATE provider_session SET status = ? WHERE id = ?').run(status, id)
    if (active !== undefined)
      db.prepare(
        `INSERT INTO derived_generation (session_id, active, normalizer_version, derived_through, highest, updated_at)
         VALUES (?, ?, 1, 0, ?, 0)`,
      ).run(id, active, active)
  }
  // Conversations write in turn, so what is stored first is not what comes first in its own ledger.
  for (let at = 0; names.some((id) => at < ledgers[id]!.rows.length); at += 1)
    for (const id of names) {
      const row = ledgers[id]!.rows[at]
      if (row === undefined) continue
      const payload = typeof row.payload === 'string' ? row.payload : JSON.stringify(row.payload)
      const generation = row.generation ?? ledgers[id]!.active ?? 0
      insert.run(`${id}-${at}`, id, generation, at, row.type, payload, at)
    }
  const before = (db.prepare('SELECT max(rowid) AS row FROM events').get() as { row: number }).row
  if (fromTheIndex) createRoutingParentIndex(db)
  const prepared = vi.spyOn(db, 'prepare')
  const store = createSessionStore(db, () => 1)
  const statements = prepared.mock.results.map(
    ({ value }) =>
      value as {
        source: string
        get: (...given: unknown[]) => unknown
        all: (...given: unknown[]) => unknown
      },
  )
  const inFull = statements.find(
    (one) => one.source.includes('$.forItsNextStart') && one.source.includes('rowid = ?'),
  )!
  const withALimit = statements
    .filter((one) => /\bLIMIT @limit\b/.test(one.source))
    .map((one) => vi.spyOn(one, 'all'))
  prepared.mockRestore()
  const reads = vi.spyOn(inFull, 'get')
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const search: object[] = []
  const steps = store.settleStrandedMessagesInSteps(
    9,
    new Set(['live']),
    undefined,
    undefined,
    ({ steps, found }) => search.push({ steps, found }),
  )
  let step = steps.next()
  while (!step.done) {
    step.value()
    step = steps.next()
  }
  const skipped = warned.mock.calls.map((line) => line.join(' '))
  warned.mockRestore()
  const written = db
    .prepare('SELECT session_id, ordinal, payload FROM events WHERE rowid > ? ORDER BY rowid')
    .all(before) as { session_id: string; ordinal: number; payload: string }[]
  return {
    count: step.value,
    written,
    skipped,
    search,
    readInFull: reads.mock.calls.length,
    askedWithALimit: withALimit.flatMap((one) => one.mock.calls).length,
  }
}

it('finds the same messages as the full search, in every kind of conversation', () => {
  const full = settled(LEDGERS, false)
  const light = settled(LEDGERS, true)
  const found = (id: string) =>
    full.written
      .filter((one) => one.session_id === id)
      .map((one) => (JSON.parse(one.payload) as { messageId: unknown }).messageId)
  const names = Object.keys(LEDGERS)
  expect(names.map((id) => [id, found(id)])).toEqual(names.map((id) => [id, LEDGERS[id]!.found]))
  expect(full.skipped).toHaveLength(4)
  expect({ ...light, readInFull: 0 }).toEqual({ ...full, readInFull: 0 })
})

it('finds the same messages in many conversations made up at random', () => {
  let seed = 2002
  const under = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  const one = <T>(of: readonly T[]): T => of[under(of.length)]!
  const ledgers: Record<string, Ledger> = { live: { rows: [queued('a')] } }
  for (let n = 0; n < 400; n += 1)
    ledgers[`made-up-${n}`] = {
      ...(under(12) === 0 ? { status: one(['ended', 'errored'] as const) } : {}),
      ...(under(12) === 0 ? { active: 1 } : {}),
      rows: Array.from({ length: under(14) }, (): Row => {
        const id = one<unknown>(['a', 'a', 'b', 'c', 3, null])
        const row = one<() => Row>([
          () => queued(id),
          () => queued(id, one([failure, { sendInProgress: true }, { sendInProgress: false }])),
          () => queued(id, one([{ forItsNextStart: true }, moved('r1'), { text: null }])),
          () => ended(id),
          () => ended(id),
          () => ended(id, 'withdrawn'),
          () => one([launched, torn('message_queued'), torn('message_unqueued'), queued('d')]),
        ])()
        return under(15) === 0 ? { ...row, generation: under(3) } : row
      }),
    }
  const full = settled(ledgers, false)
  const light = settled(ledgers, true)
  expect(full.count).toBeGreaterThan(200)
  expect(full.skipped.length).toBeGreaterThan(50)
  expect({ ...light, readInFull: 0 }).toEqual({ ...full, readInFull: 0 })
})

it('reads no message in full that has had its ending', () => {
  const delivered = Array.from({ length: 300 }, (_, n) => [queued(`m${n}`), ended(`m${n}`)]).flat()
  const light = settled({ 'a-long-one': { rows: [...delivered, queued('last')] } }, true)
  expect(light.count).toBe(1)
  expect(light.readInFull).toBe(1)
  // A limit in the statement, whatever its number, makes SQLite sort the rows the slow way.
  expect(light.askedWithALimit).toBe(0)
  // One step reads which conversations there are, and one each of them.
  expect(light.search).toEqual([{ steps: 2, found: 1 }])
})
