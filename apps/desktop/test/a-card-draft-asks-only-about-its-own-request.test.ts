import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { wholeOpenRequests } from '../src/main/saved-drafts'

/**
 * At launch main asks which of the requests behind saved card words are still open. It walks only
 * the conversations that routed one of them, not every conversation that ever asked, and answers
 * as the whole walk would for those requests.
 */

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const NOW = 1_800_000_000_000

let dir: string
let db: AppDatabase
let store: SessionStore
const next = new Map<string, number>()

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brobot2-card-draft-'))
  db = openDatabase(join(dir, 'db.sqlite'))
  applyMigrations(db, migrationsDir)
  store = createSessionStore(db)
  next.clear()
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function ordinal(id: string): number {
  const at = next.get(id) ?? 0
  next.set(id, at + 1)
  return at
}

function append(id: string, event: Parameters<SessionStore['append']>[2], at = NOW): void {
  store.append(id, ordinal(id), event, at)
}

/** A conversation whose question was passed up and escalated to the person. */
function asks(id: string, requestId: string): void {
  store.create({ id, provider: 'codex', cwd: dir, approvalMode: 'ask', profileId: 'd' })
  append(id, { type: 'request_routed', requestId, to: 'the-parent', parent: 'sess_pm' })
  append(id, { type: 'request_escalated', requestId }, NOW + 1)
}

it('walks only the conversations that routed one of the requests, with the same answer', () => {
  asks('sess_a', 'req_a')
  asks('sess_b', 'req_b')
  asks('sess_c', 'req_c')
  append('sess_c', { type: 'status', state: 'ended' }, NOW + 2)

  const whole = wholeOpenRequests(store.questionsAPersonMustAnswer())!
  const asked = store.questionsAPersonMustAnswer(undefined, ['req_a', 'req_c'])

  expect(asked.ledgers).toBe(2)
  expect(asked.rows.map((row) => row.requestId)).toEqual(['req_a'])
  for (const request of ['req_a', 'req_c'])
    expect(wholeOpenRequests(asked)!.has(request)).toBe(whole.has(request))
})

it.each([
  { row: 'is not JSON', payload: '{"requestId":"req_a"' },
  { row: 'names no request', payload: '{"type":"request_routed","to":"a-person"}' },
  {
    row: 'names an empty request',
    payload: '{"type":"request_routed","requestId":"","to":"a-person"}',
  },
])('still cannot say what is open when a routing row that $row may be the one', ({ payload }) => {
  asks('sess_a', 'req_a')
  store.create({ id: 'sess_d', provider: 'codex', cwd: dir, approvalMode: 'ask', profileId: 'd' })
  db.prepare(
    `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
     VALUES ('ev_torn', 'sess_d', 0, ?, 'request_routed', ?, ?)`,
  ).run(ordinal('sess_d'), payload, NOW)

  expect(wholeOpenRequests(store.questionsAPersonMustAnswer(undefined, ['req_a']))).toBeNull()
})
