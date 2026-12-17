import { rmSync } from 'node:fs'
import { expect, it, onTestFinished } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { createRoutingParentIndex } from '../src/main/db/routing-parent-index'
import { TURN_FOLD_INDEX, TURN_FOLD_PAYLOAD } from '../src/main/db/turn-fold-index'
import { fixtureDatabase, fixtureFolder } from './lib/host-fixture'

/**
 * Card 1343: after an update the first list folds every conversation's pieces cold. Most of a large
 * ledger's bytes are its turns' own words and prompt updates, which the fold never reads, so the
 * pieces read takes its turns from an index holding only what the fold keeps. With or without
 * that index the fold says the same.
 */
it('folds the same pieces from the turn index as from the table, and reads no turn words', () => {
  const folder = fixtureFolder('turn-fold-index-')
  const db = fixtureDatabase(folder)
  onTestFinished(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const seen: number[] = []
  let read = ''
  const prepare = db.prepare.bind(db)
  ;(db as unknown as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
    const statement = prepare(sql)
    if (!sql.includes(TURN_FOLD_PAYLOAD)) return statement
    read = sql
    const iterate = statement.iterate.bind(statement)
    return Object.assign(statement, {
      iterate: function* (...args: unknown[]) {
        for (const row of iterate(...args)) {
          seen.push(String((row as { payload: string }).payload).length)
          yield row
        }
      },
    })
  }) as typeof db.prepare
  const store = createSessionStore(db, () => 1)
  for (const id of ['giver', 'holder'])
    store.create({ id, provider: 'claude', profileId: id, cwd: folder, approvalMode: 'ask' })
  const root = store.rootOf('giver')!
  const piece = { piece: 'piece-1', parent: root.piece, givenBy: 'giver', title: 'One', brief: 'B' }
  store.recordGive(
    { ...piece, number: 1, owner: 'holder', folder: null, inputs: [] },
    store.nextOrdinal('holder'),
    { ...piece, type: 'work_given', label: `${root.label}.1` },
    1,
  )
  const words = 'w'.repeat(200_000)
  const turn = {
    type: 'user_turn',
    text: words,
    promptUpdates: { instructions: words },
    parts: [{ says: 'message', drives: 'piece-1' }],
  }
  db.prepare(
    `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
     VALUES ('evt_turn', 'holder', 0, ?, 'user_turn', ?, 2)`,
  ).run(store.nextOrdinal('holder'), JSON.stringify(turn))

  const fromTheTable = store.piecesOwnedBy('holder')
  expect(fromTheTable.map((one) => one.piece)).toContain('piece-1')
  createRoutingParentIndex(db)
  expect(
    db.prepare(`SELECT 1 FROM sqlite_master WHERE name = ?`).get(TURN_FOLD_INDEX.name),
  ).toBeDefined()
  seen.length = 0
  const fromTheIndex = createSessionStore(db, () => 1).piecesOwnedBy('holder')
  expect(fromTheIndex).toEqual(fromTheTable)
  // The turn arrived without its words or its prompt updates.
  expect(seen.length).toBeGreaterThan(0)
  expect(Math.max(...seen)).toBeLessThan(10_000)
  // With statistics, as a real workspace has them, the turns still come from their own index and
  // not from the type index that walks each turn's row.
  db.exec('ANALYZE')
  const plan = (
    prepare(`EXPLAIN QUERY PLAN ${read}`).all({
      owner: null,
      generation: null,
      from: null,
      before: null,
    }) as { detail: string }[]
  ).map((one) => one.detail)
  expect(plan).toContainEqual(
    expect.stringMatching(/^SEARCH events USING INDEX events_turn_fold_idx /),
  )
  expect(plan.join('\n')).not.toContain('events_kind_owner_idx')
})
