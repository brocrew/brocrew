import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fixtureDatabase, fixtureFolder } from './lib/host-fixture'
import type { AppDatabase } from '../src/main/db/connection'
import { createRoutingParentIndex } from '../src/main/db/routing-parent-index'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { rowsUnreadOnce } from '../src/shared/rows-unread'

/**
 * Card 1207: the last ask to stop and the conversations routing questions to one parent are read
 * without walking all history. These are the reads they replaced, kept here only to show that the
 * answers are the same on a made-up workspace with every kind of row, torn ones included.
 */
const OLD_LAST_ASK = `SELECT created_at, ordinal FROM (
   SELECT * FROM (
     SELECT created_at, ordinal FROM events
      WHERE type = 'work_interrupted' AND session_id = @session AND generation = @generation
        AND json_valid(payload)
      ORDER BY ordinal DESC LIMIT 1
   )
   UNION ALL
   SELECT * FROM (
     SELECT created_at, ordinal FROM events
      WHERE type = 'user_decision' AND session_id = @session AND generation = @generation
        AND CASE WHEN json_valid(payload) THEN
          json_extract(payload, '$.outcome') = 'cancel'
          AND json_type(payload, '$.stopsNothing') IS NOT 'true' ELSE 0 END
      ORDER BY ordinal DESC LIMIT 1
   )
 ) ORDER BY ordinal DESC LIMIT 1`
const OLD_TORN_ASKS_AFTER = `SELECT count(*) AS n FROM events
  WHERE session_id = ? AND generation = 0 AND ordinal > ?
    AND type IN ('work_interrupted', 'user_decision') AND NOT json_valid(payload)`
const OLD_ROUTING_TO = `SELECT DISTINCT routed.session_id AS id,
        CASE WHEN routed.readable THEN NULL ELSE routed.ordinal END AS unreadAt
   FROM (SELECT session_id, generation, ordinal, type,
                json_valid(payload) AS readable,
                CASE WHEN json_valid(payload) THEN payload ELSE '{}' END AS payload
           FROM events) routed
  WHERE routed.type = 'request_routed'
    AND (json_extract(routed.payload, '$.parent') = ?
         OR (NOT routed.readable
             AND routed.generation = coalesce((SELECT active FROM derived_generation g
                                                WHERE g.session_id = routed.session_id), 0)))`

const TORN = '{not json'
const PARENTS = ['sess_parent_a', 'sess_parent_b']

/** Each kind of row either read can meet, as [type, payload]. */
const ROWS: readonly (readonly [string, string])[] = [
  ['work_interrupted', JSON.stringify({ type: 'work_interrupted', by: 'a-person' })],
  ['work_interrupted', TORN],
  ['user_decision', JSON.stringify({ type: 'user_decision', requestId: 'r', outcome: 'allow' })],
  [
    'user_decision',
    JSON.stringify({
      type: 'user_decision',
      requestId: 'r',
      outcome: 'cancel',
      by: { who: 'a-person' },
    }),
  ],
  [
    'user_decision',
    JSON.stringify({
      type: 'user_decision',
      requestId: 'r',
      outcome: 'cancel',
      by: { who: 'a-person' },
      stopsNothing: true,
    }),
  ],
  ['user_decision', TORN],
  ['status', JSON.stringify({ type: 'status', state: 'working' })],
  ...PARENTS.map(
    (parent) =>
      [
        'request_routed',
        JSON.stringify({ type: 'request_routed', requestId: 'q', to: 'the-parent', parent }),
      ] as const,
  ),
  ['request_routed', JSON.stringify({ type: 'request_routed', requestId: 'q', to: 'a-person' })],
  ['request_routed', TORN],
]

describe('the last stop and the routed askers read only what can answer', () => {
  let db: AppDatabase
  let store: SessionStore
  let clock = 0
  let seed = 1207
  const random = (below: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed % below
  }

  beforeEach(() => {
    db = fixtureDatabase(fixtureFolder('brobot2-1207-'))
    store = createSessionStore(db, () => clock++)
  })
  afterEach(() => db.close())

  const conversation = (id: string) =>
    store.create({
      id,
      provider: 'claude',
      cwd: '/fictional',
      approvalMode: 'auto',
      profileId: 'p',
    })

  /** Conversations with random ledgers; a few torn routings are left in a life that ended. */
  const aWorkspace = (): string[] => {
    for (const parent of PARENTS) conversation(parent)
    const insert = db.prepare(
      `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    const ids: string[] = []
    for (let c = 0; c < 120; c++) {
      const id = `sess_fictional_${c}`
      conversation(id)
      ids.push(id)
      const length = random(25)
      for (let ordinal = 0; ordinal < length; ordinal++) {
        const [type, payload] = ROWS[random(ROWS.length)]!
        insert.run(`evt_${id}_${ordinal}`, id, 0, ordinal, type, payload, ++clock)
      }
      if (c % 7 === 0) insert.run(`evt_${id}_old`, id, 1, 0, 'request_routed', TORN, ++clock)
    }
    return ids
  }

  const theSameAnswers = (ids: readonly string[]) => {
    for (const id of ids) {
      const old = db.prepare(OLD_LAST_ASK).get({ session: id, generation: 0 }) as
        { created_at: number; ordinal: number } | undefined
      const torn = (db.prepare(OLD_TORN_ASKS_AFTER).get(id, old?.ordinal ?? -1) as { n: number }).n
      const unread = rowsUnreadOnce()
      expect(store.lastAskToStop(id, unread)?.at ?? null, id).toBe(old?.created_at ?? null)
      expect(unread.count, id).toBe(torn)
    }
    for (const parent of PARENTS) {
      const expectedUnread = rowsUnreadOnce()
      const candidates = db.prepare(OLD_ROUTING_TO).all(parent) as {
        id: string
        unreadAt: number | null
      }[]
      const expected = candidates
        .filter((candidate) => {
          if (candidate.unreadAt === null) return true
          expectedUnread.in(candidate.id)(candidate.unreadAt)
          return false
        })
        .flatMap((candidate) => [...store.routedRequestsOf(candidate.id, expectedUnread)])
        .filter((request) => request.parent === parent)
        .sort((left, right) => left.at - right.at)
      const unread = rowsUnreadOnce()
      const routed = store.questionsRoutedTo(parent, unread)
      expect(routed.length, parent).toBeGreaterThan(0)
      expect(routed).toEqual(expected)
      expect(unread.count).toBe(expectedUnread.count)
      expect(unread.count).toBeGreaterThan(0)
    }
  }

  it('answers as the whole-history reads did, with the routing indexes', () => {
    createRoutingParentIndex(db)
    theSameAnswers(aWorkspace())
  })

  it('answers as the whole-history reads did, before the routing indexes are made', () => {
    theSameAnswers(aWorkspace())
  })
})
