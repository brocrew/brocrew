import { rmSync } from 'node:fs'
import { expect, it, onTestFinished } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { ROUTED_STATUS_INDEX } from '../src/main/db/routed-status-index'
import { STATES_THAT_END_THE_PROVIDER } from '../src/shared/routed-request-events'
import { aWaitReads } from '../src/shared/questions'
import { fixtureDatabase, fixtureFolder } from './lib/host-fixture'

/**
 * Card 1343: the routed-requests scan kept a status row by reading its payload, a table read for
 * each of a large workspace's hundreds of thousands of status rows. It now finds the ones its fold
 * acts on (an ending, an error, a row it cannot read) by rowid from their own index, and keeps
 * the same rows with or without it.
 */
it('keeps the same rows with the status index as without, reading no status payload', () => {
  const folder = fixtureFolder('routed-status-index-')
  const db = fixtureDatabase(folder)
  onTestFinished(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })
  let scan = ''
  const prepare = db.prepare.bind(db)
  ;(db as unknown as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
    if (sql.includes('SELECT rowid AS row, ordinal, type FROM events')) scan = sql
    return prepare(sql)
  }) as typeof db.prepare
  const store = createSessionStore(db, () => 1)
  ;(db as unknown as { prepare: typeof db.prepare }).prepare = prepare
  store.create({
    id: 'asker',
    provider: 'claude',
    profileId: 'asker',
    cwd: folder,
    approvalMode: 'ask',
  })
  const insert = db.prepare(
    `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
     VALUES (?, 'asker', 0, ?, ?, ?, 1)`,
  )
  let ordinal = 1000
  const rows: [string, string][] = [
    ['launched', '{"type":"launched"}'],
    ['request_routed', '{"type":"request_routed","id":"q1","to":"someone"}'],
    ['status', '{"type":"status","state":"working"}'],
    ['status', '{"type":"status","state":"ended"}'],
    ['status', '{"type":"status","state":"idle"}'],
    ['status', '{"type":"status","state":"errored"}'],
    ['status', '{torn'],
    ['status', '[1]'],
    ['user_decision', '{"type":"user_decision","id":"q1"}'],
  ]
  for (const [type, payload] of rows) insert.run(`evt-${ordinal}`, ++ordinal, type, payload)
  const read = () =>
    (
      prepare(scan).all({ session: 'asker', generation: 0 }) as { ordinal: number; type: string }[]
    ).map(({ ordinal, type }) => [ordinal, type])
  const withoutTheIndex = read()
  // The ending, the error and both rows the fold cannot read as an object; not working or idle.
  expect(withoutTheIndex.filter(([, type]) => type === 'status')).toHaveLength(4)
  db.exec(`CREATE INDEX ${ROUTED_STATUS_INDEX.name} ON ${ROUTED_STATUS_INDEX.on}`)
  expect(read()).toEqual(withoutTheIndex)
  db.exec('ANALYZE')
  const plan = (
    prepare(`EXPLAIN QUERY PLAN ${scan}`).all({ session: 'asker', generation: 0 }) as {
      detail: string
    }[]
  ).map((one) => one.detail)
  expect(plan).toContain(
    `SEARCH events USING INDEX ${ROUTED_STATUS_INDEX.name} (session_id=? AND generation=?)`,
  )
  // The scan itself reads only the type index: no status payload, no table row.
  expect(plan.some((detail) => /USING COVERING INDEX events_kind_owner_idx/.test(detail))).toBe(
    true,
  )
})

it('holds the status states the fold and its invalidation act on, from their one shared list', () => {
  const terms = /json_extract\(payload, '\$\.state'\) IN \(([^)]*)\)/.exec(ROUTED_STATUS_INDEX.on)
  expect(terms?.[1]?.split(', ')).toEqual(
    [...STATES_THAT_END_THE_PROVIDER].map((state) => `'${state}'`),
  )
  for (const state of ['ended', 'errored', 'working', 'idle'])
    expect(aWaitReads('status', state)).toBe(STATES_THAT_END_THE_PROVIDER.has(state))
})
