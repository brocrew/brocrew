import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { openReadOnlyDatabase } from '../src/main/db/connection'
import { LAST_ENDING_INDEX } from '../src/main/db/last-ending-index'
import { LimitsReadEngine } from '../src/main/db/limits-read-engine'
import { LIMITS_READ_BOUNDS } from '../src/main/database/limits-bounds'
import { createRoutingParentIndex } from '../src/main/db/routing-parent-index'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { fixtureDatabase, fixtureFolder } from './lib/host-fixture'

/**
 * Working out the usage limits asks when each conversation last completed a turn. A turn's row
 * holds its whole prompt, so asking the table stepped over every prompt in the workspace and held
 * the window for seconds. It is answered from the index of turn endings, and says what the table
 * says.
 */
const HOUR = 60 * 60 * 1000
const NOW = Date.UTC(2026, 9, 16, 4)
/** A conversation that changed its account while the limit stood. */
const LIVES = [
  { sessionId: 'switched', since: 0, account: 'first' },
  { sessionId: 'switched', since: NOW - 2 * HOUR, account: 'second' },
  { sessionId: 'walled', since: 0, account: 'second' },
]

function aWorld() {
  const folder = fixtureFolder('limit-turns-')
  const db = fixtureDatabase(folder)
  onTestFinished(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const store = createSessionStore(db, () => NOW)
  for (const [id, provider] of [
    ['walled', 'claude'],
    ['switched', 'claude'],
    ['other-provider', 'codex'],
    ['no-turns', 'claude'],
  ] as const)
    store.create({ id, provider, profileId: id, cwd: folder, approvalMode: 'ask' })
  store.append(
    'walled',
    store.nextOrdinal('walled'),
    { type: 'error', fatal: false, message: 'claude is rate-limited (five_hour)' },
    NOW - 3 * HOUR,
  )
  const insert = db.prepare(
    `INSERT INTO turn (id, session_id, ordinal, prompt, opened_at, closed_at, end_reason, generation)
     VALUES (?, ?, ?, ?, 1, ?, ?, 0)`,
  )
  const turn = (session: string, ordinal: number, closed: number | null, ending: string | null) =>
    insert.run(
      `${session}-${String(ordinal)}`,
      session,
      ordinal,
      'p'.repeat(20_000),
      closed,
      ending,
    )
  // Under the first account, after the wall: it retracts only a wall of that account.
  turn('switched', 0, NOW - 150 * 60_000, 'completed')
  turn('other-provider', 0, NOW - HOUR, 'completed')
  turn('walled', 0, NOW - 4 * HOUR, 'completed')
  turn('walled', 1, NOW - HOUR, 'failed')
  return { db, folder, store, turn }
}

/** The statements a store prepares that ask turns when they completed. */
function completedTurnReads(db: ReturnType<typeof aWorld>['db'], make: () => SessionStore) {
  const prepared = vi.spyOn(db, 'prepare')
  const store = make()
  store.providerLimitsSeen(NOW, undefined, LIVES)
  const statements = prepared.mock.calls
    .map(([sql]) => String(sql))
    .filter((sql) => sql.includes('MAX(t.closed_at)'))
  prepared.mockRestore()
  return statements
}

const planOf = (db: ReturnType<typeof aWorld>['db'], sql: string) =>
  db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all(
      ...(sql.includes('@sessionId')
        ? [{ oldest: 0, sessionId: 'switched', sessionLives: '[]' }]
        : sql.includes('@after')
          ? [{ after: 0 }]
          : [0]),
    )
    .map((row) => (row as { detail: string }).detail)
    .join('\n')

it('asks no turn row for its ending: every read of completed turns is answered by the index', () => {
  const { db } = aWorld()
  createRoutingParentIndex(db)

  const reads = completedTurnReads(db, () => createSessionStore(db, () => NOW))

  expect(reads).toHaveLength(3)
  for (const sql of reads) {
    expect(sql).toContain(`INDEXED BY ${LAST_ENDING_INDEX.name}`)
    expect(planOf(db, sql)).toContain(`COVERING INDEX ${LAST_ENDING_INDEX.name}`)
  }
})

it('keeps the index in the reads of the reader worker, which only reads', () => {
  const { db, folder } = aWorld()
  createRoutingParentIndex(db)
  const reader = openReadOnlyDatabase(join(folder, 'brobot2.sqlite'), 1000)
  onTestFinished(() => {
    reader.close()
  })

  const reads = completedTurnReads(reader, () => createSessionStore(reader, () => NOW))

  expect(reads).toHaveLength(3)
  for (const sql of reads) expect(sql).toContain(`INDEXED BY ${LAST_ENDING_INDEX.name}`)
})

it('gives the reader worker no row for a conversation that completed no turn', () => {
  const { folder, store } = aWorld()
  for (let n = 0; n < 40; n++)
    store.create({
      id: `quiet-${String(n)}`,
      provider: 'claude',
      profileId: `quiet-${String(n)}`,
      cwd: folder,
      approvalMode: 'ask',
    })
  const worker = new LimitsReadEngine(join(folder, 'brobot2.sqlite'), () => NOW, {
    ...LIMITS_READ_BOUNDS,
    rows: 30,
  })
  onTestFinished(() => {
    worker.close()
  })

  const read = worker.read({
    operation: 1,
    databaseEpoch: 1,
    signInEpoch: 1,
    capturedAt: NOW,
    signInChangedAt: {},
    usage: {},
  })

  expect(read.canonical).toEqual(store.providerLimitsSeen(NOW))
})

it('says the same limits with the index, without it, read at once and kept', () => {
  const { db, turn } = aWorld()
  const limits = () => {
    const store = createSessionStore(db, () => NOW)
    return {
      kept: store.providerLimitsSeen(NOW),
      byAccount: store.providerLimitsSeen(NOW, undefined, LIVES),
      atOnce: db.transaction(() => store.providerLimitsSeen(NOW))(),
    }
  }
  const without = limits()
  // No Claude conversation completed a turn after the wall under the account that hit it.
  expect(without.byAccount.rows).toHaveLength(1)
  expect(without.kept.rows).toEqual([])
  expect(without.atOnce).toEqual(without.kept)

  createRoutingParentIndex(db)
  expect(limits()).toEqual(without)

  turn('walled', 2, NOW - 30 * 60_000, 'completed')
  expect(limits().byAccount.rows).toEqual([])
})
