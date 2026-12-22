import { rmSync } from 'node:fs'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createRoutingParentIndex } from '../src/main/db/routing-parent-index'
import { createSessionStore } from '../src/main/db/session-store'
import { PERSON_LAST_WROTE_WITHIN_TURNS } from '../src/main/db/session-store-parts/session-store-rows'
import { TURN_FOLD_INDEX } from '../src/main/db/turn-fold-index'
import { fixtureDatabase, fixtureFolder } from './lib/host-fixture'

/**
 * Whether a person has written in a conversation, and when, is read from its newest turns. A
 * resume asked it on the main thread, and every turn's own row, which holds its words, was a cold
 * page. The small turn index holds what the answer takes of a turn, so the read walks that, and
 * says what the table said for each kind of ledger.
 */
const turn = (extra: object = {}) => ({ type: 'user_turn', text: 'words', ...extra })
const theProvider = { attribution: 'provider_transcript' }
const theApp = { attribution: 'app_authored' }
const aTurn = (at: number, one: object | string) => ({ at, turn: one })

const ledgers: Record<string, { at: number; turn: object | string }[]> = {
  'person-last': [aTurn(10, turn())],
  // The older turn is the person's; the newer ones are the app's or the provider's words.
  'agents-after': [
    aTurn(10, turn()),
    aTurn(20, turn(theProvider)),
    aTurn(30, turn({ ...theApp, work: { id: 'w' } })),
    aTurn(40, turn({ ...theApp, relayedFrom: 'x' })),
  ],
  'only-agents': [aTurn(10, turn(theProvider)), aTurn(20, turn({ ...theApp, work: { id: 'w' } }))],
  'app-authored-plain': [aTurn(10, turn(theApp))],
  'an-answer': [aTurn(10, turn({ ...theProvider, appNotice: 'an-answer-to-a-question' }))],
  'in-parts': [
    aTurn(10, turn({ parts: [{ text: 'a', ...theProvider }, { text: 'b' }] })),
    aTurn(20, turn(theProvider)),
  ],
  'torn-newest': [aTurn(10, turn()), aTurn(20, '{not json')],
  'older-than-the-newest-200': [
    aTurn(1, turn()),
    ...Array.from({ length: PERSON_LAST_WROTE_WITHIN_TURNS }, (_, n) =>
      aTurn(10 + n, turn(theProvider)),
    ),
  ],
}

function aWorld() {
  const folder = fixtureFolder('last-words-')
  const db = fixtureDatabase(folder)
  onTestFinished(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const prepared = vi.spyOn(db, 'prepare')
  const store = createSessionStore(db, () => 1)
  const insert = db.prepare(
    `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
     VALUES (?, ?, 0, ?, 'user_turn', ?, ?)`,
  )
  for (const [id, turns] of Object.entries(ledgers)) {
    store.create({ id, provider: 'claude', profileId: id, cwd: folder, approvalMode: 'ask' })
    turns.forEach((one, ordinal) => {
      const payload = typeof one.turn === 'string' ? one.turn : JSON.stringify(one.turn)
      insert.run(`${id}-${String(ordinal)}`, id, ordinal, payload, one.at)
    })
  }
  return { db, prepared, store }
}

const answers = (store: ReturnType<typeof aWorld>['store']) =>
  Object.fromEntries(Object.keys(ledgers).map((id) => [id, store.whenAPersonLastWrote(id)]))

it('says when a person last wrote exactly as the turn rows say, for each kind of ledger', () => {
  const { db, prepared, store } = aWorld()
  const without = answers(store)
  expect(without).toEqual({
    'person-last': 10,
    'agents-after': 10,
    'only-agents': null,
    'app-authored-plain': 10,
    'an-answer': 10,
    'in-parts': 10,
    'torn-newest': 10,
    'older-than-the-newest-200': null,
  })

  createRoutingParentIndex(db)
  prepared.mockClear()
  const withIndex = createSessionStore(db, () => 1)

  expect(answers(withIndex)).toEqual(without)
  const reading = prepared.mock.calls
    .map(([sql]) => String(sql))
    .filter((sql) => sql.includes(`INDEXED BY ${TURN_FOLD_INDEX.name}`))
  expect(reading).toHaveLength(1)
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${reading[0]!}`).all('a-conversation', 0, 200)
  expect(JSON.stringify(plan)).toContain(`USING INDEX ${TURN_FOLD_INDEX.name}`)
})
