import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { fixtureDatabase, fixtureFolder } from './lib/host-fixture'

const SESSION = 'fictional-session'
let folder: string
let db: AppDatabase
let store: SessionStore

beforeEach(() => {
  folder = fixtureFolder('newest-turn-')
  db = fixtureDatabase(folder)
  store = createSessionStore(db, () => 10)
  store.create({
    id: SESSION,
    provider: 'codex',
    cwd: folder,
    approvalMode: 'ask',
    profileId: 'fictional-profile',
  })
})

afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

it('checks only the latest turn for an idle conversation with a long history', () => {
  db.prepare(
    `WITH RECURSIVE ordinals(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM ordinals WHERE n < 2999)
     INSERT INTO turn (id, session_id, ordinal, prompt, opened_at, closed_at, end_reason)
     SELECT 'turn-' || n, ?, n, 'fictional message', n, n + 1, 'completed' FROM ordinals`,
  ).run(SESSION)

  // Keep the real table and its indexes. Count evaluations of the closure check through the view.
  let checked = 0
  db.function('counted_closed_at', (closedAt: number | null) => {
    checked++
    return closedAt
  })
  db.exec(`CREATE TEMP VIEW turn AS
    SELECT id, session_id, ordinal, generation, prompt, opened_at, blocked_at, end_reason,
           counted_closed_at(closed_at) AS closed_at
      FROM main.turn`)

  expect(store.theOpenTurn(SESSION)).toBeNull()
  expect(checked).toBe(1)
})

it('finds the newest open turn in the active generation and observes its closure', () => {
  expect(store.theOpenTurn(SESSION)).toBeNull()
  store.append(SESSION, 0, { type: 'user_turn', text: 'first' }, 1)
  const first = store.theOpenTurn(SESSION)
  expect(first).toMatchObject({ generation: 0, blocked: false, openedAt: 1 })

  store.append(SESSION, 1, { type: 'user_turn', text: 'second' }, 2)
  const second = store.theOpenTurn(SESSION)
  expect(second).toMatchObject({ generation: 0, blocked: false, openedAt: 2 })
  expect(second?.id).not.toBe(first?.id)
  expect(store.turns(SESSION).map((turn) => turn.closedAt)).toEqual([2, null])

  const staged = store.beginGeneration(SESSION)
  store.appendGeneration(SESSION, staged, [
    { ordinal: 0, at: 3, event: { type: 'user_turn', text: 'rebuilt' } },
  ])
  expect(store.theOpenTurn(SESSION)).toEqual(second)
  expect(store.closeOpenTurn(SESSION, 'interrupted', 4)).toBe(true)
  expect(store.theOpenTurn(SESSION)).toBeNull()
  expect(store.promoteGeneration(SESSION, staged, { normalizerVersion: 1, derivedThrough: 1 })).toBe(
    true,
  )
  expect(store.theOpenTurn(SESSION)).toBeNull()
  store.append(SESSION, store.nextOrdinal(SESSION), { type: 'user_turn', text: 'third' }, 11)
  expect(store.theOpenTurn(SESSION)).toMatchObject({
    generation: staged,
    blocked: false,
    openedAt: 11,
  })
})
