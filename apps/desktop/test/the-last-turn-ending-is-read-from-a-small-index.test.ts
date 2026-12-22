import { rmSync } from 'node:fs'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { createRoutingParentIndex } from '../src/main/db/routing-parent-index'
import { LAST_ENDING_INDEX } from '../src/main/db/last-ending-index'
import { fixtureDatabase, fixtureFolder } from './lib/host-fixture'

/**
 * Card 1512: a list build names every conversation's newest closed turn ending. A turn's row holds
 * its whole prompt, so reading the ending from the table stepped over the prompt's pages, a cold
 * random read for each conversation. The ending is read from a small index instead, and a list
 * built with it says exactly what one built without it says.
 */
function aWorld() {
  const folder = fixtureFolder('last-ending-')
  const db = fixtureDatabase(folder)
  onTestFinished(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const prepared = vi.spyOn(db, 'prepare')
  const statements = () => prepared.mock.calls.map(([sql]) => String(sql))
  const first = createSessionStore(db, () => 1)
  for (const id of ['closed-last', 'open-last', 'no-turns', 'earlier-life', 'two-lives'])
    first.create({ id, provider: 'claude', profileId: id, cwd: folder, approvalMode: 'ask' })
  const insert = db.prepare(
    `INSERT INTO turn (id, session_id, ordinal, prompt, opened_at, closed_at, end_reason, generation)
     VALUES (?, ?, ?, ?, 1, ?, ?, ?)`,
  )
  const turn = (
    session: string,
    ordinal: number,
    ending: string | null,
    generation = 0,
    prompt = 'p'.repeat(5_000),
  ) =>
    insert.run(
      `${session}-${String(generation)}-${String(ordinal)}`,
      session,
      ordinal,
      prompt,
      ending === null ? null : 2,
      ending,
      generation,
    )
  turn('closed-last', 0, 'completed')
  turn('closed-last', 1, 'failed')
  // The newest turn is still open, so the one before it is the ending.
  turn('open-last', 0, 'interrupted')
  turn('open-last', 1, null)
  // A turn of a life the conversation is no longer in is not its ending.
  turn('earlier-life', 0, 'ended', 1)
  turn('two-lives', 0, 'completed', 0)
  turn('two-lives', 0, 'failed', 1)
  db.prepare(
    `INSERT INTO derived_generation (session_id, active, normalizer_version, derived_through, highest, updated_at)
     VALUES ('two-lives', 1, 1, 0, 1, 1)`,
  ).run()
  return { db, prepared, statements, store: first }
}

/** What SQLite says it will do for a statement, one line to a step. */
const planOf = (db: ReturnType<typeof aWorld>['db'], sql: string, ...values: unknown[]) =>
  db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all(...values)
    .map((row) => (row as { detail: string }).detail)
    .join('\n')

const endings = (store: ReturnType<typeof aWorld>['store']) =>
  Object.fromEntries(
    [...store.catalogue().resumable, ...store.catalogue().unresumable].map((row) => [
      row.sessionId,
      row.lastEnding,
    ]),
  )

it('reads the same endings with the index as without it', () => {
  const { db, statements, store } = aWorld()
  const without = endings(store)
  expect(without).toEqual({
    'closed-last': 'failed',
    'open-last': 'interrupted',
    'no-turns': null,
    'earlier-life': null,
    'two-lives': 'failed',
  })
  expect(statements().filter((sql) => sql.includes(LAST_ENDING_INDEX.name))).toEqual([])

  createRoutingParentIndex(db)
  const withIndex = createSessionStore(db, () => 1)

  expect(endings(withIndex)).toEqual(without)
  expect(withIndex.catalogue()).toEqual(store.catalogue())
})

it('names the index in every statement that reads an ending, and the plan reads nothing else of a turn', () => {
  const { db, prepared, statements } = aWorld()
  createRoutingParentIndex(db)
  prepared.mockClear()
  createSessionStore(db, () => 1)

  const reading = statements().filter((sql) => sql.includes('last_end_reason'))
  expect(reading).toHaveLength(3)
  for (const sql of reading) expect(sql).toContain(`INDEXED BY ${LAST_ENDING_INDEX.name}`)
  expect(planOf(db, reading[0]!)).toContain(`COVERING INDEX ${LAST_ENDING_INDEX.name}`)
})

/**
 * Card 2429: whether a conversation has events is asked of the small turn index first, since a turn
 * is written with the event that opens it; the events index is read only for a conversation with
 * no turn. The answer is the one the events index gives.
 */
it('says a conversation has events exactly as the events index says, for each kind of ledger', () => {
  const { db, store } = aWorld()
  const ledgers = ['turned', 'only-registered', 'only-chatter', 'empty', 'other-life']
  for (const id of ledgers)
    store.create({ id, provider: 'claude', profileId: id, cwd: '/fictional', approvalMode: 'ask' })
  const event = db.prepare(
    `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
     VALUES (?, ?, ?, ?, ?, '{}', 1)`,
  )
  const turn = db.prepare(
    `INSERT INTO turn (id, session_id, ordinal, prompt, opened_at, generation)
     VALUES (?, ?, 0, 'words', 1, ?)`,
  )
  event.run('e1', 'turned', 0, 1, 'service_registered')
  event.run('e2', 'turned', 0, 2, 'user_turn')
  turn.run('t1', 'turned', 0)
  event.run('e3', 'only-registered', 0, 1, 'service_registered')
  event.run('e4', 'only-chatter', 0, 1, 'assistant_message')
  // Its newest life is the second; the first holds a turn, the second only a registration.
  db.prepare(
    `INSERT INTO derived_generation (session_id, active, normalizer_version, derived_through, highest, updated_at)
     VALUES ('other-life', 1, 1, 0, 1, 1)`,
  ).run()
  event.run('e5', 'other-life', 0, 1, 'user_turn')
  turn.run('t2', 'other-life', 0)
  event.run('e6', 'other-life', 1, 1, 'service_registered')

  const said = Object.fromEntries(
    [...store.catalogue().resumable, ...store.catalogue().unresumable].map((row) => [
      row.sessionId,
      row.hasTranscript,
    ]),
  )
  const events = db
    .prepare(
      `SELECT provider_session.id AS id,
         EXISTS (SELECT 1 FROM events
                  WHERE events.session_id = provider_session.id
                    AND events.generation = coalesce(g.active, 0)
                    AND events.ordinal NOT IN (
                      SELECT registered.ordinal FROM events AS registered
                       WHERE registered.type = 'service_registered'
                         AND registered.session_id = provider_session.id
                         AND registered.generation = coalesce(g.active, 0))) AS has
       FROM provider_session LEFT JOIN derived_generation g ON g.session_id = provider_session.id`,
    )
    .all() as { id: string; has: number }[]

  expect(said).toMatchObject({
    turned: true,
    'only-registered': false,
    'only-chatter': true,
    empty: false,
    'other-life': false,
  })
  for (const { id, has } of events.filter(({ id }) => ledgers.includes(id)))
    expect(said[id], id).toBe(has === 1)
})

/**
 * Card 1649: a list build asks each conversation that is not running whether its newest turn is
 * open. That is in the small index too, so the turn's row, which holds its prompt, is read only for
 * a turn that is open; the answer is the one the turn table gives.
 */
it('says which turn is open exactly as the turn table does, reading its row only for an open one', () => {
  const { db, prepared, statements, store } = aWorld()
  store.create({
    id: 'old-open',
    provider: 'claude',
    profileId: 'old-open',
    cwd: '/fictional',
    approvalMode: 'ask',
  })
  const turn = db.prepare(
    `INSERT INTO turn (id, session_id, ordinal, prompt, opened_at, closed_at, end_reason, generation)
     VALUES (?, 'old-open', ?, 'words', 1, ?, ?, 0)`,
  )
  // An older turn that was never closed is not the open one once a newer turn is closed.
  turn.run('old-open-0', 0, null, null)
  turn.run('old-open-1', 1, 2, 'completed')
  const ids = ['closed-last', 'open-last', 'no-turns', 'earlier-life', 'two-lives', 'old-open']
  const open = (reading: typeof store) =>
    Object.fromEntries(ids.map((id) => [id, reading.theOpenTurn(id)?.id ?? null]))
  const without = open(store)
  expect(without).toEqual({
    'closed-last': null,
    'open-last': 'open-last-0-1',
    'no-turns': null,
    'earlier-life': null,
    'two-lives': null,
    'old-open': null,
  })

  createRoutingParentIndex(db)
  prepared.mockClear()
  const withIndex = createSessionStore(db, () => 1)

  // The turn's own row is read once in all: for the one conversation whose newest turn is open.
  const at = prepared.mock.calls.findIndex(([sql]) =>
    String(sql).includes('blocked_at, opened_at FROM ('),
  )
  const turnRowReads = vi.spyOn(prepared.mock.results[at]!.value as { get(): unknown }, 'get')
  expect(open(withIndex)).toEqual(without)
  expect(turnRowReads).toHaveBeenCalledTimes(1)
  const reading = statements().filter((sql) => sql.includes('SELECT closed_at FROM turn'))
  expect(reading).toHaveLength(1)
  expect(reading[0]).toContain(`INDEXED BY ${LAST_ENDING_INDEX.name}`)
  expect(planOf(db, reading[0]!, 'a-conversation', 0)).toContain(
    `COVERING INDEX ${LAST_ENDING_INDEX.name}`,
  )
})
