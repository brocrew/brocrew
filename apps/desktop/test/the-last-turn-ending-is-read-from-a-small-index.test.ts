import { rmSync } from 'node:fs'
import { expect, it, onTestFinished } from 'vitest'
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
  const statements: string[] = []
  const prepare = db.prepare.bind(db)
  ;(db as unknown as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
    statements.push(sql)
    return prepare(sql)
  }) as typeof db.prepare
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
  return { db, statements, store: first }
}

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
  expect(statements.filter((sql) => sql.includes(LAST_ENDING_INDEX.name))).toEqual([])

  createRoutingParentIndex(db)
  const withIndex = createSessionStore(db, () => 1)

  expect(endings(withIndex)).toEqual(without)
  expect(withIndex.catalogue()).toEqual(store.catalogue())
})

it('names the index in every statement that reads an ending, and the plan reads nothing else of a turn', () => {
  const { db, statements } = aWorld()
  createRoutingParentIndex(db)
  statements.length = 0
  createSessionStore(db, () => 1)

  const reading = statements.filter((sql) => sql.includes('last_end_reason'))
  expect(reading).toHaveLength(3)
  for (const sql of reading) expect(sql).toContain(`INDEXED BY ${LAST_ENDING_INDEX.name}`)
  const plan = db
    .prepare(`EXPLAIN QUERY PLAN ${reading[0]!}`)
    .all()
    .map((row) => (row as { detail: string }).detail)
    .join('\n')
  expect(plan).toContain(`COVERING INDEX ${LAST_ENDING_INDEX.name}`)
})
