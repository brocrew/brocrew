import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { deriveRoutedRequests } from './helpers/derive-routed-requests'
import { rowsUnreadOnce } from '../src/shared/rows-unread'
import type { PersistedEvent } from '../src/main/db/ledger-row-types'
import type { TranscriptEvent } from '../src/shared/conversation-events'

/**
 * A `launched` row holds the text a conversation was given, often tens of kilobytes, and the routed
 * requests fold only needs to know the row exists. The fold must give the answer it always gave
 * without reading that payload, so a long ledger's cold fold does not parse every launch's text.
 */

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const NOW = 1_800_000_000_000
const ID = 'sess_asker'

let dir: string
let db: AppDatabase
let store: SessionStore

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brobot2-routed-launch-'))
  db = openDatabase(join(dir, 'db.sqlite'))
  applyMigrations(db, migrationsDir)
  store = createSessionStore(db)
  store.create({ id: ID, provider: 'codex', cwd: dir, approvalMode: 'ask', profileId: 'd' })
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const routed = (requestId: string): TranscriptEvent =>
  ({ type: 'request_routed', requestId, to: 'the-parent', parent: 'sess_pm' }) as TranscriptEvent
const asked = (requestId: string): TranscriptEvent =>
  ({
    type: 'question_asked',
    requestId,
    prompt: 'Which one?',
    questions: [{ id: 'answer', prompt: 'Which one?', options: [] }],
  }) as TranscriptEvent
const launched = (given: string): TranscriptEvent =>
  ({ type: 'launched', given, promptStart: 'start' }) as unknown as TranscriptEvent
const ended = { type: 'status', state: 'ended' } as TranscriptEvent

function ledger(launch: TranscriptEvent | null): TranscriptEvent[] {
  return [
    routed('req_a'),
    asked('req_b'),
    routed('req_b'),
    ...(launch === null ? [] : [launch]),
    ended,
  ]
}

function write(events: readonly TranscriptEvent[]): void {
  events.forEach((event, ordinal) => store.append(ID, ordinal, event, NOW + ordinal))
}

/** What the fold gives over the same events, with no database in between. */
function oracle(events: readonly TranscriptEvent[]) {
  const entries: PersistedEvent[] = events.map((event, ordinal) => ({
    ordinal,
    at: NOW + ordinal,
    event: event.type === 'launched' ? ({ type: 'launched' } as TranscriptEvent) : event,
  }))
  return deriveRoutedRequests(ID, entries)
}

describe('the routed requests fold and a launched row', () => {
  it('gives the answer the events give, with large launched rows present', () => {
    const events = ledger(launched('g'.repeat(200_000)))
    write(events)
    const answer = store.routedRequestsOf(ID, rowsUnreadOnce())
    expect(answer).toEqual(oracle(events))
    // The launch is what keeps the asked question open past the stop, so it must still count.
    expect(answer.map((one) => [one.requestId, one.state])).not.toEqual(
      oracle(ledger(null)).map((one) => [one.requestId, one.state]),
    )
  })

  it('does not read a launched row payload', () => {
    write(ledger(null).slice(0, 3))
    // A payload that cannot be parsed: a fold that read it would report the row unread.
    db.prepare(
      `INSERT INTO events (id, session_id, ordinal, type, payload, created_at, turn_id, generation)
       VALUES ('ev_launch', ?, 3, 'launched', '{"type":"launched","given":', ?, NULL, 0)`,
    ).run(ID, NOW + 3)
    store.append(ID, 4, ended, NOW + 4)
    const unread = rowsUnreadOnce()
    const answer = store.routedRequestsOf(ID, unread)
    expect(unread.count).toBe(0)
    expect(answer.map((one) => [one.requestId, one.state])).toEqual(
      oracle(ledger(launched(''))).map((one) => [one.requestId, one.state]),
    )
  })
})
