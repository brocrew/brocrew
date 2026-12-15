import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'

/**
 * The startup repair settles every held message a restart left waiting. It reads each conversation's
 * `message_queued`, `message_unqueued` and `launched` rows only, so its cost follows those rows and
 * not the length of the conversation. These cases pin what it settles on mixed ledgers.
 */
const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
let root: string | undefined
afterEach(() => {
  vi.restoreAllMocks()
  if (root) rmSync(root, { recursive: true, force: true })
  root = undefined
})

type Row = { type: string; payload?: unknown; raw?: string; ordinal?: number; generation?: number }

function world(
  ledgers: Record<string, { status?: string; active?: number; rows: Row[] }>,
  readText?: string[],
) {
  root = mkdtempSync(join(tmpdir(), 'repair-kinds-'))
  const db = openDatabase(join(root, 'a.sqlite'))
  applyMigrations(db, migrations)
  for (const [id, ledger] of Object.entries(ledgers)) {
    db.prepare(
      `INSERT INTO provider_session (id, provider, cwd, status, created_at, updated_at) VALUES (?, 'claude', '/', ?, 0, 0)`,
    ).run(id, ledger.status ?? 'idle')
    if (ledger.active !== undefined)
      db.prepare(
        `INSERT INTO derived_generation (session_id, active, normalizer_version, derived_through, highest, updated_at) VALUES (?, ?, 1, 0, ?, 0)`,
      ).run(id, ledger.active, ledger.active)
    ledger.rows.forEach((row, i) =>
      db
        .prepare(
          `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, 0)`,
        )
        .run(
          `${id}-${i}`,
          id,
          row.generation ?? ledger.active ?? 0,
          row.ordinal ?? i + 1,
          row.type,
          row.raw ?? JSON.stringify({ type: row.type, ...(row.payload as object) }),
        ),
    )
  }
  if (readText !== undefined) {
    const record = (row: unknown) => {
      if (row === null || typeof row !== 'object') return
      for (const value of Object.values(row)) {
        if (typeof value === 'string') readText.push(value)
      }
    }
    const prepare = db.prepare.bind(db)
    vi.spyOn(db, 'prepare').mockImplementation((sql) => {
      const statement = prepare(sql)
      if (sql.includes('FROM events') && sql.includes('payload')) {
        const all = statement.all.bind(statement)
        vi.spyOn(statement, 'all').mockImplementation((...params) => {
          const rows = all(...params)
          rows.forEach(record)
          return rows
        })
        const get = statement.get.bind(statement)
        vi.spyOn(statement, 'get').mockImplementation((...params) => {
          const row = get(...params)
          record(row)
          return row
        })
      }
      return statement
    })
  }
  const store = createSessionStore(db)
  const abandoned = (id: string) =>
    (
      db
        .prepare(
          `SELECT payload FROM events WHERE session_id = ? AND type = 'message_unqueued' ORDER BY ordinal`,
        )
        .all(id) as { payload: string }[]
    )
      .map((r) => JSON.parse(r.payload) as { messageId: string; reason: string })
      .filter((p) => p.reason === 'abandoned')
      .map((p) => p.messageId)
  return { db, store, abandoned }
}

const turn = (): Row[] => [
  { type: 'user_turn', payload: { text: 'hi' } },
  { type: 'turn', payload: { state: 'completed' } },
]
const queued = (messageId: string, extra: object = {}): Row => ({
  type: 'message_queued',
  payload: { messageId, text: `words ${messageId}`, ...extra },
})
const unqueued = (messageId: string, reason = 'delivered'): Row => ({
  type: 'message_unqueued',
  payload: { messageId, reason, text: 'x' },
})

it('settles only the messages still waiting, on ledgers with none, some or all three kinds', () => {
  const { db, store, abandoned } = world({
    none: { rows: [{ type: 'status', payload: { state: 'idle' } }, ...turn(), ...turn()] },
    all: {
      rows: [
        { type: 'launched' },
        ...turn(),
        queued('a-ended'),
        ...turn(),
        unqueued('a-ended'),
        queued('a-waiting'),
        ...turn(),
        queued('a-for-next-start', { forItsNextStart: true }),
        { type: 'launched' },
        queued('a-waiting-after-start'),
      ],
    },
    onlyQueued: { rows: [queued('q1'), ...turn(), queued('q2')] },
    onlyUnqueued: { rows: [...turn(), unqueued('gone')] },
    ended: { status: 'ended', rows: [{ type: 'launched' }, queued('e1')] },
    torn: { rows: [queued('t1'), { type: 'message_queued', raw: '{broken' }, queued('t2')] },
  })
  expect(store.settleStrandedMessages(1_000, new Set())).toBe(7)
  expect(abandoned('none')).toEqual([])
  expect(abandoned('all')).toEqual(['a-waiting', 'a-for-next-start', 'a-waiting-after-start'])
  expect(abandoned('onlyQueued')).toEqual(['q1', 'q2'])
  expect(abandoned('onlyUnqueued')).toEqual([])
  expect(abandoned('ended')).toEqual([])
  expect(abandoned('torn')).toEqual(['t1', 't2'])
  // A second repair finds nothing left to settle.
  expect(store.settleStrandedMessages(2_000, new Set())).toBe(0)
  db.close()
})

it('leaves a conversation that is running alone', () => {
  const { db, store, abandoned } = world({
    live: { rows: [queued('l1')] },
    idle: { rows: [queued('i1')] },
  })
  expect(store.settleStrandedMessages(1_000, new Set(['live']))).toBe(1)
  expect(abandoned('live')).toEqual([])
  expect(abandoned('idle')).toEqual(['i1'])
  db.close()
})

it('loads the text of stranded messages without copying delivered bodies into main', () => {
  const readText: string[] = []
  const delivered = 'The earlier delivered body '.repeat(2_000)
  const waiting = 'The still-held body'
  const { db, store, abandoned } = world(
    {
      mixed: {
        rows: [
          queued('earlier', { text: delivered }),
          unqueued('earlier'),
          queued('held', { text: waiting }),
        ],
      },
    },
    readText,
  )
  try {
    expect(store.settleStrandedMessages(1_000, new Set())).toBe(1)
    expect(readText.some((value) => value.includes(delivered))).toBe(false)
    expect(readText).toContain(waiting)
    expect(abandoned('mixed')).toEqual(['held'])
  } finally {
    db.close()
  }
})

it('reads the active generation, and settles in the order the rows were stored', () => {
  const { db, store, abandoned } = world({
    gen: {
      active: 2,
      rows: [
        // An older generation's waiting message is not this ledger's.
        { ...queued('stale'), generation: 1, ordinal: 1 },
        // Stored out of ordinal order: the repair settles in stored order.
        { ...queued('late'), ordinal: 6 },
        { ...queued('early'), ordinal: 2 },
        { ...queued('ended'), ordinal: 4 },
        { ...unqueued('ended'), ordinal: 5 },
      ],
    },
  })
  expect(store.settleStrandedMessages(1_000, new Set())).toBe(2)
  expect(abandoned('gen')).toEqual(['late', 'early'])
  expect(store.settleStrandedMessages(2_000, new Set())).toBe(0)
  db.close()
})
