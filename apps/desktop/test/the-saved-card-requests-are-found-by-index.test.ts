import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createRoutingParentIndex } from '../src/main/db/routing-parent-index'
import { SESSIONS_THAT_ROUTED_ONE_OF } from '../src/main/db/routed-request-index'
import { createSessionStore } from '../src/main/db/session-store'
import { wholeOpenRequests } from '../src/main/saved-drafts'

/**
 * At launch main finds the conversations that routed the requests behind saved card words. On a
 * 20 GB workspace that read every routing row's payload, a cold 3.4 s; now it seeks an index.
 */

const migrations = fileURLToPath(new URL('../src/main/db/migrations', import.meta.url))
let dir: string
let db: AppDatabase
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brobot2-card-request-index-'))
  db = openDatabase(join(dir, 'db.sqlite'))
  applyMigrations(db, migrations)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const routed = (session: string, ordinal: number, payload: string) =>
  db
    .prepare(
      `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
       VALUES (?, ?, 0, ?, 'request_routed', ?, 1)`,
    )
    .run(`${session}-${ordinal}`, session, ordinal, payload)

const found = (requests: string[]) =>
  (db.prepare(SESSIONS_THAT_ROUTED_ONE_OF).all(JSON.stringify(requests)) as { id: string }[])
    .map((row) => row.id)
    .sort()

const planOf = (requests: string[]) =>
  (
    db
      .prepare(`EXPLAIN QUERY PLAN ${SESSIONS_THAT_ROUTED_ONE_OF}`)
      .all(JSON.stringify(requests)) as {
      detail: string
    }[]
  )
    .map((row) => row.detail)
    .join(' | ')

it('finds the conversations that routed the requests, and those with a row naming none', () => {
  const store = createSessionStore(db)
  for (const id of ['a', 'b', 'c', 'd', 'e'])
    store.create({ id, provider: 'codex', cwd: dir, approvalMode: 'ask', profileId: 'd' })
  routed('a', 1, '{"requestId":"req_a","to":"the-parent"}')
  routed('b', 1, '{"requestId":"req_b","to":"the-parent"}')
  routed('c', 1, '{"requestId":"req_c","to":"the-parent"}')
  routed('d', 1, '{"requestId":"req_a"')
  routed('e', 1, '{"to":"a-person"}')
  createRoutingParentIndex(db)

  expect(found(['req_a'])).toEqual(['a', 'd', 'e'])
  expect(found(['req_b', 'req_c'])).toEqual(['b', 'c', 'd', 'e'])
  expect(found([])).toEqual(['d', 'e'])
})

it('seeks its two indexes and scans no table', () => {
  createRoutingParentIndex(db)
  const plan = planOf(['req_a'])
  expect(plan).toContain('events_request_id_idx')
  expect(plan).toContain('events_request_without_id_idx')
  expect(plan).not.toMatch(/SCAN events(?! USING)/)
})

it('answers the same with the indexes as without them, and still cannot say when a row names none', () => {
  const store = createSessionStore(db)
  store.create({ id: 'a', provider: 'codex', cwd: dir, approvalMode: 'ask', profileId: 'd' })
  store.append(
    'a',
    0,
    { type: 'request_routed', requestId: 'req_a', to: 'the-parent', parent: 'p' },
    1,
  )
  store.append('a', 1, { type: 'request_escalated', requestId: 'req_a' }, 2)
  const open = () => [
    ...(wholeOpenRequests(store.questionsAPersonMustAnswer(undefined, ['req_a'])) ?? []),
  ]

  const without = open()
  createRoutingParentIndex(db)
  expect(open()).toEqual(without)
  expect(without).toEqual(['req_a'])

  store.create({ id: 'd', provider: 'codex', cwd: dir, approvalMode: 'ask', profileId: 'd' })
  routed('d', 1, '{')
  expect(wholeOpenRequests(store.questionsAPersonMustAnswer(undefined, ['req_a']))).toBeNull()
})
