import { vi } from 'vitest'
import type { AppDatabase } from '../../src/main/db/connection'
import type { SessionStore } from '../../src/main/db/session-store'
import type { TranscriptEvent } from '../../src/shared/conversation-events'

/** Records the SQL of every read `target` runs, whether it materializes rows or streams them. */
export function recordReads(target: AppDatabase, ran: string[]): void {
  const prepare = target.prepare.bind(target)
  vi.spyOn(target, 'prepare').mockImplementation((sql) => {
    const statement = prepare(sql)
    const get = statement.get.bind(statement)
    vi.spyOn(statement, 'get').mockImplementation((...args) => {
      ran.push(sql)
      return get(...args)
    })
    const all = statement.all.bind(statement)
    vi.spyOn(statement, 'all').mockImplementation((...args) => {
      ran.push(sql)
      return all(...args)
    })
    const iterate = statement.iterate.bind(statement)
    vi.spyOn(statement, 'iterate').mockImplementation((...args) => {
      ran.push(sql)
      return iterate(...args)
    })
    return statement
  })
}

/** A row written in plain SQL, past the store's own writes. */
export function aRawRow(
  db: AppDatabase,
  store: Pick<SessionStore, 'nextOrdinal'>,
  id: string,
  type: string,
  payload: object | string,
  at: number,
  ordinal = store.nextOrdinal(id),
  generation = 0,
): string {
  const key = `raw-${id}-${generation}-${ordinal}`
  db.prepare(
    `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    key,
    id,
    generation,
    ordinal,
    type,
    typeof payload === 'string' ? payload : JSON.stringify(payload),
    at,
  )
  return key
}

/** A question this app asked, routed to a person. */
export function aQuestionRouted(
  put: (id: string, event: TranscriptEvent) => unknown,
  id: string,
  requestId: string,
): void {
  put(id, {
    type: 'question_asked',
    requestId,
    prompt: 'Which fictional tone?',
    questions: [{ id: 'answer', prompt: 'Which fictional tone?', options: [] }],
  })
  put(id, { type: 'request_routed', requestId, to: 'a-person' })
}

/** How many times one ledger's routed requests were read from its first routing. */
export const wholeRoutedFoldsIn = (ran: readonly string[]): number =>
  ran.filter((sql) => sql.includes('AND (ordinal >= (SELECT min(ordinal)')).length
