import { rmSync } from 'node:fs'
import { expect, it, onTestFinished } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { createRoutingParentIndex } from '../src/main/db/routing-parent-index'
import {
  PIECE_ROW_PAYLOAD,
  PIECE_ROW_TERM,
  PIECES_COVER_INDEX,
  QUESTIONS_COVER_INDEX,
  ROUTED_COVER_INDEX,
  ROUTED_COVER_TERM,
  ROUTED_ROW_PAYLOAD,
} from '../src/main/db/fold-cover-indexes'
import { eventTrimWriter } from '../src/main/db/event-retention'
import { ROUTED_REQUEST_EVENT_TYPES } from '../src/shared/routed-request-events'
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
    '{"type":"message_queued","messageId":"m1","text":"held","sent":"x","attachments":[{"path":"/fictional","kind":"file"}]}',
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
  // A question about a piece stored as null, which a take-back naming no piece leaves open: read
  // as absent, it would end with it.
  add(
    'giver',
    'question_asked',
    `{"type":"question_asked","requestId":"q5","piece":null,"label":"L","prompt":"long words","questions":${questions}}`,
  )
  add(
    'giver',
    'request_routed',
    '{"type":"request_routed","requestId":"q5","to":"the-parent","parent":"holder","originalOpening":{"conversation":"giver","ordinal":1}}',
  )
  add('giver', 'work_taken_back', '{"type":"work_taken_back","by":"giver"}')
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
  expect([...raised.keys()].sort()).toEqual(['q4', 'q5', 'u1'])
  expect(routed.find((one) => one.requestId === 'q5')?.state).toBe('open')
  expect(statements.some((sql) => sql.includes(PIECES_COVER_INDEX.name))).toBe(false)

  createRoutingParentIndex(db)
  for (const { name } of [PIECES_COVER_INDEX, ROUTED_COVER_INDEX, QUESTIONS_COVER_INDEX])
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
  const routedRead = readThrough(ROUTED_COVER_INDEX.name)
  const raisedRead = readThrough(QUESTIONS_COVER_INDEX.name)
  expect(piecesRead).toBeDefined()
  expect(routedRead).toBeDefined()
  expect(raisedRead).toBeDefined()
  expect(planOf(piecesRead!, ['holder', 0, 0, 1e9])).toContainEqual(
    expect.stringMatching(
      new RegExp(`^SEARCH events USING COVERING INDEX ${PIECES_COVER_INDEX.name} `),
    ),
  )
  const walks = (index: string) =>
    expect.stringMatching(new RegExp(`^SEARCH events USING COVERING INDEX ${index} `))
  expect(planOf(routedRead!, ['giver', 0, 5008])).toContainEqual(walks(ROUTED_COVER_INDEX.name))
  expect(planOf(raisedRead!, ['giver', 0, Number.NEGATIVE_INFINITY])).toContainEqual(
    walks(QUESTIONS_COVER_INDEX.name),
  )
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

const COVER_INDEXES = [PIECES_COVER_INDEX, ROUTED_COVER_INDEX, QUESTIONS_COVER_INDEX]
const readsOf = (store: ReturnType<typeof createSessionStore>) => [
  store.piecesOwnedBy('holder'),
  store.routedRequestsOf('giver'),
  store.questionsRaisedIn('giver'),
]

it('says each index it builds with its seconds and size, and nothing once they are built', () => {
  const { db } = aWorld('covering-indexes-said-')
  const said: string[] = []
  createRoutingParentIndex(db, undefined, (line) => said.push(line))
  // On Windows the file is first read through once, which says so; the builds are the rest.
  const builds = () => said.filter((line) => !/ the file through/.test(line))
  for (const line of builds()) expect(line).toMatch(/^built the index \w+ in \d+\.\d s, \d+ MB$/)
  const names = builds().map((line) => line.split(' ')[3])
  expect(new Set(names).size).toBe(names.length)
  for (const { name } of COVER_INDEXES) expect(names).toContain(name)
  createRoutingParentIndex(db, undefined, (line) => said.push(line))
  expect(builds()).toHaveLength(names.length)
})

it('drops the indexes earlier builds made, and reads the same without them', () => {
  const { db, store } = aWorld('covering-indexes-retired-')
  // As earlier builds made them, whole payloads and all.
  const routedTypes = ROUTED_REQUEST_EVENT_TYPES.filter(
    (type) => type !== 'status' && type !== 'launched',
  )
  const listed = (types: readonly string[]) => types.map((type) => `'${type}'`).join(', ')
  const retired = {
    events_wait_cover_idx: `events(session_id, generation, ordinal, type, created_at, payload)
      WHERE type IN (${listed([...routedTypes, 'user_input_request'])})`,
    events_routed_cover_idx: `events(session_id, generation, ordinal, type, created_at, payload)
      WHERE type IN (${listed(routedTypes)})`,
    events_questions_cover_idx: `events(type, session_id, generation, ordinal, payload)
      WHERE type IN ('user_input_request', 'question_asked')`,
    events_questions_keys_idx: `events(type, session_id, generation, ordinal,
      (CASE WHEN json_valid(payload) THEN json_remove(payload, '$.label') ELSE payload END))
      WHERE type IN ('user_input_request', 'question_asked')`,
    events_pieces_cover_idx: `events(session_id, generation, ordinal, type, created_at,
      (CASE WHEN json_valid(payload) THEN json_remove(payload, '$.sent', '$.given') ELSE payload END))
      WHERE type IN ('work_given', 'turn', 'status')`,
  }
  for (const [name, on] of Object.entries(retired)) db.exec(`CREATE INDEX ${name} ON ${on}`)
  const wanted = readsOf(store())
  const said: string[] = []
  createRoutingParentIndex(db, undefined, (line) => said.push(line))
  for (const name of Object.keys(retired)) {
    expect(db.prepare(`SELECT 1 FROM sqlite_master WHERE name = ?`).get(name)).toBeUndefined()
    expect(said).toContainEqual(
      expect.stringMatching(new RegExp(`^dropped the index ${name}, .* in \\d+\\.\\d s$`)),
    )
  }
  expect(readsOf(store())).toEqual(wanted)
  expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
})

it('holds in the routed and pieces indexes only the keys their reads take, nulls kept and absent keys absent', () => {
  const { db } = aWorld('covering-indexes-keys-')
  createRoutingParentIndex(db)
  const held = (expression: string, index: string, term: string) =>
    Object.fromEntries(
      (
        db
          .prepare(
            `SELECT json_extract(payload, '$.requestId') AS id, ${expression} AS kept
               FROM events INDEXED BY ${index}
              WHERE session_id = 'giver' AND generation = 0 AND ordinal >= 0 AND ${term}
                AND type = 'question_asked'`,
          )
          .all() as { id: string; kept: string }[]
      ).map(({ id, kept }) => [id, JSON.parse(kept)]),
    )
  expect(held(ROUTED_ROW_PAYLOAD, ROUTED_COVER_INDEX.name, ROUTED_COVER_TERM)).toEqual({
    q4: { type: 'question_asked', requestId: 'q4' },
    q5: { type: 'question_asked', requestId: 'q5', piece: null },
  })
  const queued = db
    .prepare(
      `SELECT ${PIECE_ROW_PAYLOAD} AS kept FROM events INDEXED BY ${PIECES_COVER_INDEX.name}
        WHERE session_id = 'holder' AND generation = 0 AND ordinal >= 0 AND ${PIECE_ROW_TERM}
          AND type = 'message_queued'`,
    )
    .pluck()
    .get() as string
  expect(JSON.parse(queued)).toEqual({ type: 'message_queued', messageId: 'm1' })
})

it('trims covered rows with the indexes built, and the database stays whole', () => {
  const { db, store } = aWorld('covering-indexes-trimmed-')
  createRoutingParentIndex(db)
  const idsOf = (session: string, where: string) =>
    db
      .prepare(`SELECT id FROM events WHERE session_id = ? AND ${where}`)
      .pluck()
      .all(session) as string[]
  // The torn row, a queued message whose words the pieces index leaves out, and a turn; a routed
  // question with its answer, and a question raised.
  const trimmed = {
    holder: idsOf('holder', `(payload = '{torn' OR type IN ('message_queued', 'turn'))`),
    giver: idsOf('giver', `json_extract(payload, '$.requestId') IN ('q1', 'q4')`),
  }
  expect(trimmed.holder).toHaveLength(3)
  expect(trimmed.giver).toHaveLength(3)
  const trim = eventTrimWriter(db)
  for (const [session, ids] of Object.entries(trimmed))
    expect(trim({ session, active: 0, ids, before: 10 }).changed).toBe(ids.length)
  expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
  const fromIndexes = readsOf(store())
  expect([...(fromIndexes[2] as Map<string, unknown>).keys()].sort()).toEqual(['q5', 'u1'])
  for (const { name } of COVER_INDEXES) db.exec(`DROP INDEX ${name}`)
  expect(readsOf(store())).toEqual(fromIndexes)
})

it('reads more routed rows than one batch holds, in order, with the index as without it', () => {
  const { db, store } = aWorld('covering-indexes-many-routed-')
  const insert = db.prepare(
    `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
     VALUES (?, 'giver', 0, ?, ?, ?, 3)`,
  )
  let ordinal = 10_000
  const add = (type: string, payload: object = {}) =>
    insert.run(`many-${ordinal}`, ++ordinal, type, JSON.stringify({ type, ...payload }))
  add('launched')
  for (let n = 0; n < 600; n++) {
    add('request_routed', { requestId: `r${n}`, to: 'the-parent', parent: 'holder' })
    if (n % 7 === 0) add('user_decision', { requestId: `r${n}`, outcome: 'answered' })
    if (n % 50 === 0) add('status', { state: 'working' })
    // An ending between batches leaves what is still open abandoned, and only that.
    if (n === 300) {
      add('status', { state: 'ended' })
      add('launched')
    }
  }
  const fromTable = store().routedRequestsOf('giver')
  createRoutingParentIndex(db)
  const fromIndex = store().routedRequestsOf('giver')
  expect(fromIndex.length).toBeGreaterThan(600)
  expect(fromIndex).toEqual(fromTable)
  const stateOf = (id: string) => fromIndex.find((one) => one.requestId === id)?.state
  expect([stateOf('r1'), stateOf('r7'), stateOf('r599'), stateOf('r595')]).toEqual([
    'abandoned',
    'answered',
    'open',
    'answered',
  ])
})

it('loses nothing when an open is cut short, and the next open builds what is missing', () => {
  const { db, store } = aWorld('covering-indexes-cut-short-')
  const wanted = store().routedRequestsOf('giver')
  const built = (name: string) =>
    db.prepare(`SELECT 1 FROM sqlite_master WHERE name = ?`).get(name) !== undefined
  const exec = db.exec.bind(db)
  let cut = true
  ;(db as unknown as { exec: typeof db.exec }).exec = ((sql: string) => {
    if (cut && sql.includes(ROUTED_COVER_INDEX.name)) throw new Error('the open was cut short')
    return exec(sql)
  }) as typeof db.exec
  const told: string[] = []
  createRoutingParentIndex(db, (line) => told.push(line))
  expect(told).toHaveLength(1)
  expect(told[0]).toContain(ROUTED_COVER_INDEX.name)
  expect(built(PIECES_COVER_INDEX.name)).toBe(true)
  expect(built(ROUTED_COVER_INDEX.name)).toBe(false)
  // Reading goes on without the index that is missing.
  expect(store().routedRequestsOf('giver')).toEqual(wanted)

  cut = false
  createRoutingParentIndex(db, (line) => told.push(line))
  expect(told).toHaveLength(1)
  expect(built(ROUTED_COVER_INDEX.name)).toBe(true)
  expect(store().routedRequestsOf('giver')).toEqual(wanted)
})
