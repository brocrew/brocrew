import { expect, it, onTestFinished } from 'vitest'
import { FOLD_TERM } from '../src/main/db/fold-index'
import type { EventRow } from '../src/main/db/ledger-row-types'
import { toPersistedEvents } from '../src/main/db/stored-event-codec'
import { fixtureStoreStatements } from './lib/host-fixture'

/**
 * The newest launch of a conversation is found through the index that leads with the type. Before,
 * it was looked for backwards through every fold row after it. Both give the same row, or none.
 */
interface Row {
  readonly type: string
  readonly payload: string
  readonly generation?: number
}
const row = (type: string, more: object = {}): Row => ({
  type,
  payload: JSON.stringify({ type, ...more }),
})
const launch = (serverSessionKey?: string): Row =>
  row('launched', {
    model: 'fictional-model',
    ...(serverSessionKey === undefined
      ? {}
      : { onServer: { connectionId: 'fictional-oven', serverSessionKey } }),
  })
const torn: Row = { type: 'launched', payload: '{"type":"launched"' }
const later = (count: number): Row[] =>
  Array.from({ length: count }, (_, n) => row(n % 2 === 0 ? 'status' : 'turn', { state: 'idle' }))

const LEDGERS: Record<string, { readonly active?: number; readonly rows: readonly Row[] }> = {
  empty: { rows: [] },
  'never-launched': { rows: later(3) },
  'launched-once-long-ago': { rows: [launch('key-1'), ...later(40)] },
  'here-after-a-server': { rows: [launch('key-1'), ...later(2), launch(), ...later(2)] },
  'on-a-server-after-here': { rows: [launch(), ...later(2), launch('key-2'), ...later(2)] },
  'the-newest-is-damaged': { rows: [launch('key-1'), ...later(2), torn, ...later(2)] },
  'all-are-damaged': { rows: [torn, ...later(1), torn] },
  'an-old-row-without-its-type': { rows: [{ type: 'launched', payload: '{}' }, ...later(1)] },
  'not-an-object': { rows: [launch(), { type: 'launched', payload: '7' }] },
  'an-older-generation': {
    active: 1,
    rows: [launch('key-1'), { ...launch('key-2'), generation: 0 }, ...later(1)],
  },
}

let seed = 2762
const under = (n: number) => (seed = (seed * 48271) % 2147483647) % n
for (let n = 0; n < 200; n += 1)
  LEDGERS[`made-up-${n}`] = {
    ...(under(5) === 0 ? { active: 1 } : {}),
    rows: Array.from({ length: under(12) }, (_, at) => ({
      ...[launch(), launch(`key-${at}`), torn, ...later(4)][under(7)]!,
      ...(under(8) === 0 ? { generation: under(2) } : {}),
    })),
  }

it('gives the row the walk through the fold rows gave, in every conversation', () => {
  const { folder, db, store, prepared, close } = fixtureStoreStatements('newest-launch-')
  onTestFinished(close)
  const insert = db.prepare(
    `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
  for (const [id, { active, rows }] of Object.entries(LEDGERS)) {
    store.create({ id, provider: 'claude', profileId: id, cwd: folder, approvalMode: 'ask' })
    if (active !== undefined)
      db.prepare(
        `INSERT INTO derived_generation (session_id, active, normalizer_version, derived_through, highest, updated_at)
         VALUES (?, ?, 1, 0, ?, 0)`,
      ).run(id, active, active)
    rows.forEach((one, at) =>
      insert.run(`${id}-${at}`, id, one.generation ?? active ?? 0, at, one.type, one.payload, at),
    )
  }
  const walk = db.prepare(
    `SELECT ordinal, payload, created_at FROM events INDEXED BY events_fold_idx
      WHERE ${FOLD_TERM} AND session_id = ? AND generation = ? AND type = 'launched'
        AND ordinal < ?
      ORDER BY ordinal DESC LIMIT 1`,
  )
  const before = (id: string, below: number, from: number) => {
    for (let at = below; ;) {
      const found = walk.all(id, LEDGERS[id]!.active ?? 0, at) as EventRow[]
      if (found[0] === undefined || found[0].ordinal < from) return null
      const read = toPersistedEvents(found)[0]
      if (read !== undefined) return read
      at = found[0].ordinal
    }
  }
  let launches = 0
  for (const [id, { rows }] of Object.entries(LEDGERS))
    for (const below of [Number.MAX_SAFE_INTEGER, rows.length - 1, 2])
      for (const from of [0, 1, 3]) {
        const was = before(id, below, from)
        expect([id, below, from, store.newestOfType!(id, 'launched', below, from)]).toEqual([
          id,
          below,
          from,
          was,
        ])
        if (was !== null) launches += 1
      }
  expect(launches).toBeGreaterThan(200)

  const reads = prepared.filter(
    (sql) => sql.startsWith('SELECT ordinal, payload, created_at') && sql.includes("= 'launched'"),
  )
  expect(reads).toEqual([])
})
