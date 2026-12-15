import { expect, it, onTestFinished } from 'vitest'
import { createRoutingParentIndex } from '../src/main/db/routing-parent-index'
import { rowsUnreadOnce } from '../src/shared/rows-unread'
import { fixtureStoreStatements } from './lib/host-fixture'

function ledger() {
  const { db, store, folder, prepared, close } = fixtureStoreStatements('last-ended-turn-')
  onTestFinished(close)
  const session = 'fictional-conversation'
  store.create({
    id: session,
    provider: 'codex',
    cwd: folder,
    approvalMode: 'ask',
    profileId: 'fictional-profile',
  })
  return { db, store, prepared, session }
}

it('seeks ending evidence without scanning every event attached to the turn', () => {
  const { db, prepared } = ledger()
  createRoutingParentIndex(db)
  const query = prepared.find((sql) =>
    sql.includes("type IN ('turn', 'error', 'work_interrupted', 'user_decision'"),
  )
  expect(query).toBeDefined()
  expect(query).not.toMatch(/INDEXED\s+BY/i)
  const bindings = (query!.match(/\?/g) ?? []).map(() => null)
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${query}`).all(...bindings) as { detail: string }[]
  const eventReads = plan.filter(({ detail }) => /^(SEARCH|SCAN) events\b/.test(detail))
  expect(eventReads).toHaveLength(1)
  expect(eventReads[0]!.detail).toContain('events_last_turn_ending_idx (turn_id=?)')
})

it('keeps stop attribution, a fault and unread evidence when ordinals arrive out of order', () => {
  const { db, store, session } = ledger()
  store.append(session, 5, { type: 'provider_turn' }, 100)
  store.append(session, 2, { type: 'error', message: 'provider fault', fatal: false }, 110)
  store.append(session, 6, { type: 'work_interrupted', by: 'a-person' }, 120)
  store.append(session, 7, { type: 'error', message: 'unread event', fatal: false }, 130)
  db.prepare("UPDATE events SET payload = '{' WHERE session_id = ? AND ordinal = 7").run(session)
  store.append(session, 8, { type: 'turn', state: 'interrupted' }, 140)
  store.append(session, 9, { type: 'user_turn', text: 'a later turn' }, 150)

  const ending = {
    how: 'it-was-stopped-and-it-faulted',
    who: 'a-person',
    asker: null,
    startedAt: 100,
    endedAt: 140,
    startedByItsProvider: true,
    since: 'a-turn-is-running-now',
  }
  const checkEnding = () => {
    const unread = rowsUnreadOnce()
    expect(store.lastEndedTurn(session, unread)).toEqual(ending)
    expect(unread.count).toBe(1)
    expect(unread.ledgersSkipped).toBe(0)
  }
  checkEnding()
  createRoutingParentIndex(db)
  checkEnding()
})
