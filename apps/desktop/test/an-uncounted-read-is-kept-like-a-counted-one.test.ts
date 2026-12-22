import { expect, it, vi } from 'vitest'
import type { AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { aFilesWorkspace, aGivenTaskTold } from './helpers/a-given-task-told'

/**
 * A store read that takes no count of unread rows is answered from the kept fold, as a counted one
 * is, so the main thread's loops that ask once per piece, question or session no longer fold that
 * ledger whole on every call. The answer is a fresh store's at every step.
 */

/** The SQL of every statement `db` runs from now on. */
function recorded(db: AppDatabase): string[] {
  const ran: string[] = []
  const prepare = db.prepare.bind(db)
  vi.spyOn(db, 'prepare').mockImplementation((sql) => {
    const statement = prepare(sql)
    for (const method of ['get', 'all', 'iterate'] as const) {
      const run = statement[method].bind(statement) as (...args: unknown[]) => unknown
      vi.spyOn(statement, method).mockImplementation(((...args: unknown[]) => {
        ran.push(sql)
        return run(...args)
      }) as never)
    }
    return statement
  })
  return ran
}

function aBusyHolder() {
  const f = aFilesWorkspace()
  const given = aGivenTaskTold(f)
  const append = (id: string, event: Record<string, unknown>) =>
    f.store.append(id, f.store.nextOrdinal(id), event as never, 4)
  append(given.holder, { type: 'user_turn', text: 'Fictional work underway', drives: given.id })
  append(given.holder, {
    type: 'question_asked',
    requestId: 'q1',
    prompt: 'Which fictional tone?',
    questions: [{ id: 'answer', prompt: 'Which fictional tone?', options: [] }],
  })
  append(given.holder, { type: 'request_routed', requestId: 'q1', to: 'a-person', parent: null })
  append(given.holder, { type: 'turn', state: 'completed' })
  append(given.giver, { type: 'work_stall_told', piece: given.id, messageId: 'm1' })
  return { f, given, append }
}

type Read = (store: SessionStore, holder: string, giver: string) => unknown
const reads: [string, Read, string][] = [
  ['piecesOwnedBy', (store, holder) => store.piecesOwnedBy(holder), 'json_remove'],
  ['openPiecesOf', (store, holder) => store.openPiecesOf(holder), 'json_remove'],
  ['workAnAskerShows', (store, holder) => store.workAnAskerShows(holder, null), 'json_remove'],
  [
    'turnBlockPiecesOwnedBy',
    (store, holder) => store.turnBlockPiecesOwnedBy(holder),
    'json_remove',
  ],
  [
    'questionStatesIn',
    (store, holder) => [...store.questionStatesIn(holder)],
    "json_type(payload, '$.questions')",
  ],
  [
    'workReportedTo',
    (store, _holder, giver) => [...store.workReportedTo(giver)],
    "type = 'work_stall_told')",
  ],
]

it.each(reads)('%s without a count is kept, and answers as a fresh store', (_name, read, whole) => {
  const { f, given, append } = aBusyHolder()
  const ran = recorded(f.db)
  const store = createSessionStore(f.db)
  const fresh = () => read(createSessionStore(f.db), given.holder, given.giver)

  const first = read(store, given.holder, given.giver)
  expect(first).toEqual(fresh())
  ran.length = 0
  expect(read(store, given.holder, given.giver)).toEqual(first)
  expect(ran.filter((sql) => sql.includes(whole))).toEqual([])

  append(given.holder, { type: 'status', state: 'idle' })
  append(given.giver, { type: 'status', state: 'idle' })
  expect(read(store, given.holder, given.giver)).toEqual(fresh())
})

it('a ledger with a row it cannot read is read uncounted again, as before', () => {
  const { f, given } = aBusyHolder()
  f.db
    .prepare(
      `INSERT INTO events(id, session_id, ordinal, type, payload, created_at, generation)
       VALUES (?, ?, ?, 'work_status_set', '{', 4, 0)`,
    )
    .run('torn-row', given.holder, f.store.nextOrdinal(given.holder))
  const store = createSessionStore(f.db)
  expect(store.piecesOwnedBy(given.holder)).toEqual(
    createSessionStore(f.db).piecesOwnedBy(given.holder),
  )
  expect(store.openPiecesOf(given.holder)).toEqual(
    createSessionStore(f.db).openPiecesOf(given.holder),
  )
})
