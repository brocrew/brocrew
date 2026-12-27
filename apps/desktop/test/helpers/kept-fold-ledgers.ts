import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { vi } from 'vitest'
import { type AppDatabase, openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../../src/main/db/session-store'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { theFirstFreeName } from '../lib/the-first-free-name'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../../src/main/db/migrations')

/** A store on a migrated file of its own, recording every read its connection runs. */
export function aRecordedStore(prefix: string, now: number) {
  const folder = mkdtempSync(join(tmpdir(), prefix))
  const file = join(folder, 'brobot2.sqlite')
  const db = openDatabase(file)
  applyMigrations(db, migrations)
  const ran: string[] = []
  recordReads(db, ran)
  const store = createSessionStore(db, () => now, undefined, theFirstFreeName)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const close = (): void => {
    vi.restoreAllMocks()
    db.close()
    rmSync(folder, { recursive: true, force: true })
  }
  return { folder, file, db, store, ran, close }
}

/** Records the SQL of every read `target` runs, whether it materializes rows or streams them. */
function recordReads(target: AppDatabase, ran: string[]): void {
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
