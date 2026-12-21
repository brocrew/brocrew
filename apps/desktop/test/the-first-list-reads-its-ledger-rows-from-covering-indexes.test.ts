import { rmSync } from 'node:fs'
import { expect, it, onTestFinished } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { createRoutingParentIndex } from '../src/main/db/routing-parent-index'
import { PIECES_COVER_INDEX, WAIT_COVER_INDEX } from '../src/main/db/fold-cover-indexes'
import { fixtureDatabase, fixtureFolder } from './lib/host-fixture'

/**
 * Card 1573: the first list after launch folds every conversation cold, and what it spends its time
 * on is one random read of the events table for each ledger row, about 850,000 of them on a
 * Default-scale workspace. The pieces fold, the routed fold and the raised-questions read take those
 * rows from covering indexes instead, in one walk, and say the same with them as without.
 */
function aWorld(name: string) {
  const folder = fixtureFolder(name)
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
  for (const id of ['giver', 'holder'])
    first.create({ id, provider: 'claude', profileId: id, cwd: folder, approvalMode: 'ask' })
  const root = first.rootOf('giver')!
  const piece = { piece: 'piece-1', parent: root.piece, givenBy: 'giver', title: 'One', brief: 'B' }
  first.recordGive(
    { ...piece, number: 1, owner: 'holder', folder: null, inputs: [] },
    first.nextOrdinal('holder'),
    { ...piece, type: 'work_given', label: `${root.label}.1` },
    1,
  )
  const insert = db.prepare(
    `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
     VALUES (?, ?, 0, ?, ?, ?, 2)`,
  )
  let ordinal = 5000
  const add = (session: string, type: string, payload: string) =>
    insert.run(`evt-${ordinal}`, session, ++ordinal, type, payload)
  add('holder', 'status', '{"type":"status","state":"working"}')
  add('holder', 'user_turn', '{"type":"user_turn","text":"words","parts":[{"says":"message"}]}')
  add(
    'holder',
    'message_queued',
    '{"type":"message_queued","messageId":"m1","text":"held","sent":"x"}',
  )
  add('holder', 'turn', '{"type":"turn","state":"completed","given":"y"}')
  add('holder', 'status', '{"type":"status","state":"idle"}')
  add('holder', 'status', '{torn')
  add('giver', 'launched', '{"type":"launched"}')
  add(
    'giver',
    'request_routed',
    '{"type":"request_routed","requestId":"q1","to":"the-parent","parent":"holder","sent":"s"}',
  )
  add(
    'giver',
    'request_routed',
    '{"type":"request_routed","requestId":"q2","to":"the-parent","parent":"holder"}',
  )
  add('giver', 'user_decision', '{"type":"user_decision","requestId":"q1","outcome":"answered"}')
  add('giver', 'request_resolved', '{"type":"request_resolved","id":"q2"}')
  add('giver', 'status', '{"type":"status","state":"ended"}')
  const questions = '[{"id":"a","prompt":"which?","options":[{"label":"yes"}]}]'
  add(
    'giver',
    'question_asked',
    `{"type":"question_asked","requestId":"q4","prompt":"which?","questions":${questions}}`,
  )
  add(
    'giver',
    'user_input_request',
    `{"type":"user_input_request","id":"u1","prompt":"which?","questions":${questions}}`,
  )
  return { db, statements, store: () => createSessionStore(db, () => 1), prepare }
}

it('says the same from the covering indexes as from the table', () => {
  const { db, statements, store, prepare } = aWorld('covering-indexes-')
  const before = store()
  const pieces = before.piecesOwnedBy('holder')
  const routed = before.routedRequestsOf('giver')
  const raised = before.questionsRaisedIn('giver')
  expect(pieces.map((one) => one.piece)).toContain('piece-1')
  expect(routed.length).toBeGreaterThan(0)
  expect([...raised.keys()].sort()).toEqual(['q4', 'u1'])
  expect(statements.some((sql) => sql.includes(PIECES_COVER_INDEX.name))).toBe(false)

  createRoutingParentIndex(db)
  for (const { name } of [PIECES_COVER_INDEX, WAIT_COVER_INDEX])
    expect(db.prepare(`SELECT 1 FROM sqlite_master WHERE name = ?`).get(name)).toBeDefined()
  statements.length = 0
  const after = store()
  expect(after.piecesOwnedBy('holder')).toEqual(pieces)
  expect(after.routedRequestsOf('giver')).toEqual(routed)
  expect(after.questionsRaisedIn('giver')).toEqual(raised)

  // With statistics, as a real workspace has them, each read still walks its own index and reads no
  // table row.
  db.exec('ANALYZE')
  const planOf = (sql: string, parameters: unknown[]) =>
    (prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...parameters) as { detail: string }[]).map(
      (one) => one.detail,
    )
  const readThrough = (index: string) =>
    statements.find((sql) => sql.includes(`INDEXED BY ${index}`) && !sql.startsWith('CREATE'))
  const piecesRead = readThrough(PIECES_COVER_INDEX.name)
  const waitReads = statements.filter(
    (sql) => sql.includes(`INDEXED BY ${WAIT_COVER_INDEX.name}`) && !sql.startsWith('CREATE'),
  )
  const routedRead = waitReads.find((sql) => sql.includes('LIMIT 256'))
  const raisedRead = waitReads.find((sql) => sql.includes('json_type(payload'))
  expect(piecesRead).toBeDefined()
  expect(routedRead).toBeDefined()
  expect(raisedRead).toBeDefined()
  expect(planOf(piecesRead!, ['holder', 0, 0, 1e9])).toContainEqual(
    expect.stringMatching(
      new RegExp(`^SEARCH events USING COVERING INDEX ${PIECES_COVER_INDEX.name} `),
    ),
  )
  const walksItsIndex = expect.stringMatching(
    new RegExp(`^SEARCH events USING COVERING INDEX ${WAIT_COVER_INDEX.name} `),
  )
  expect(planOf(routedRead!, ['giver', 0, 5008])).toContainEqual(walksItsIndex)
  expect(planOf(raisedRead!, ['giver', 0, Number.NEGATIVE_INFINITY])).toContainEqual(walksItsIndex)
})

it('answers a ledger written after the indexes were built from them too', () => {
  const { db, store } = aWorld('covering-indexes-late-')
  createRoutingParentIndex(db)
  const reading = store()
  const answered = reading.routedRequestsOf('giver')
  db.prepare(
    `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
     VALUES ('evt-late', 'giver', 0, 9000, 'request_routed', '{"type":"request_routed","requestId":"q3","to":"the-parent","parent":"holder"}', 3)`,
  ).run()
  expect(store().routedRequestsOf('giver').length).toBe(answered.length + 1)
})

it('loses nothing when an open is cut short, and the next open builds what is missing', () => {
  const { db, store } = aWorld('covering-indexes-cut-short-')
  const wanted = store().routedRequestsOf('giver')
  const built = (name: string) =>
    db.prepare(`SELECT 1 FROM sqlite_master WHERE name = ?`).get(name) !== undefined
  const exec = db.exec.bind(db)
  let cut = true
  ;(db as unknown as { exec: typeof db.exec }).exec = ((sql: string) => {
    if (cut && sql.includes(WAIT_COVER_INDEX.name)) throw new Error('the open was cut short')
    return exec(sql)
  }) as typeof db.exec
  const told: string[] = []
  createRoutingParentIndex(db, (line) => told.push(line))
  expect(told).toHaveLength(1)
  expect(told[0]).toContain(WAIT_COVER_INDEX.name)
  expect(built(PIECES_COVER_INDEX.name)).toBe(true)
  expect(built(WAIT_COVER_INDEX.name)).toBe(false)
  // Reading goes on without the index that is missing.
  expect(store().routedRequestsOf('giver')).toEqual(wanted)

  cut = false
  createRoutingParentIndex(db, (line) => told.push(line))
  expect(told).toHaveLength(1)
  expect(built(WAIT_COVER_INDEX.name)).toBe(true)
  expect(store().routedRequestsOf('giver')).toEqual(wanted)
})
