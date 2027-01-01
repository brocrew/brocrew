import { fixtureStoreStatements } from './lib/host-fixture'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AppDatabase } from '../src/main/db/connection'
import { FOLD_EVENT_TYPES, FOLD_TERM, FOLD_TYPE_LIST } from '../src/main/db/fold-index'
import { ROUTED_STATUS_INDEX } from '../src/main/db/routed-status-index'

/**
 * 🔴 **F071 · the ledger folds read through their own index** — `events_fold_idx`.
 *
 * ⛔ **What it fixed**: the person's look, every five seconds, read four folds whose statements
 * filtered `type` over `events_session_ordinal_uq`, so SQLite read every row of a ledger to test its
 * type. Measured on a database of 174,000 events: the main process burst 160 ms every five seconds,
 * and 280 ms at twice the events.
 *
 * ⚑ **What this pins**: the index the migration created holds exactly `FOLD_EVENT_TYPES`, in its
 * order; every statement the store names it in carries that list; and SQLite reads each of them
 * through it. ⛔ SQLite uses a partial index only for a WHERE that implies the index's, word for
 * word — a list that drifted would stop the store from starting, and §1's control shows that.
 */
describe('F071 · the ledger folds read through their own index', () => {
  let close: () => void
  let db: AppDatabase
  /** The SQL of every statement the store prepares, as it prepares it. */
  let prepared: string[]

  beforeEach(() => {
    ;({ db, prepared, close } = fixtureStoreStatements('brobot2-fold-index-'))
    // As opening builds it: the routed scan finds its status rows from it (card 1343).
    db.exec(`CREATE INDEX ${ROUTED_STATUS_INDEX.name} ON ${ROUTED_STATUS_INDEX.on}`)
  })

  afterEach(() => {
    close()
  })

  const isOwnerSchedule = (sql: string): boolean =>
    sql.includes('AS first_listed') && sql.includes('AND session_id = ?')
  const stopSeeks = (): string[] => {
    const newest = prepared.filter((sql) => sql.includes('$.stopsNothing'))
    const torn = prepared.filter(
      (sql) =>
        sql.includes("type IN ('work_interrupted', 'user_decision')") &&
        sql.includes('NOT json_valid(payload)'),
    )
    expect(newest).toHaveLength(1)
    expect(torn).toHaveLength(1)
    return [...newest, ...torn]
  }
  const throughTheIndex = (): string[] => {
    const reads = prepared.filter(
      (sql) =>
        sql.includes('events_fold_idx') ||
        (sql.includes('events_kind_owner_idx') && sql.includes(FOLD_TERM)),
    )
    expect(reads.filter(isOwnerSchedule)).toHaveLength(1)
    // Include the failed turn's sent-message read, the two Stop reads that seek their own kinds,
    // a held notice's newest queue row, and the launch needed by messages held for the next start.
    expect([...reads.filter((sql) => !isOwnerSchedule(sql)), ...stopSeeks()]).toHaveLength(27)
    return reads
  }

  describe('§1 · one list: the migration’s index and the statements', () => {
    it('⛔ the index the migrations create holds FOLD_EVENT_TYPES, in its order', () => {
      const row = db
        .prepare(`SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'events_fold_idx'`)
        .get() as { sql: string } | undefined
      expect(row, 'no migration creates events_fold_idx').toBeDefined()
      const listed = /IN \(([^)]*)\)/.exec(row?.sql ?? '')?.[1] ?? ''
      expect([...listed.matchAll(/'([^']*)'/g)].map((one) => one[1])).toEqual([...FOLD_EVENT_TYPES])
      expect(listed).toBe(FOLD_TYPE_LIST)
      expect(row?.sql).toContain('(`session_id`,`generation`,`ordinal`)')
    })

    it('⛔ every statement that names the index carries the same list', () => {
      const reads = throughTheIndex()
      const kindReads = reads.filter((sql) => sql.includes('events_kind_owner_idx'))
      // The keyed schedule read joins the other type-index reads.
      expect(kindReads.filter(isOwnerSchedule)).toHaveLength(1)
      expect(kindReads.filter((sql) => !isOwnerSchedule(sql))).toHaveLength(16)
      expect(
        kindReads.filter(
          (sql) =>
            sql.startsWith('SELECT ordinal FROM events') && sql.includes("type = 'launched'"),
        ),
      ).toHaveLength(1)
      // The routed read sorts row ids through the index and reads each payload by row id (card
      // 397); both routed reads drop sent and given in the parse, not in SQL (card 801).
      expect(
        kindReads.filter((sql) => sql.includes("json_remove(payload, '$.sent', '$.given')")),
      ).toHaveLength(0)
      const keyed = kindReads.filter((sql) => sql.includes('SELECT rowid AS row, ordinal'))
      expect(keyed).toHaveLength(1)
      // The waiting messages, the startup repair's held messages, and whether a window's kept
      // messages moved.
      expect(
        kindReads.filter(
          (sql) =>
            sql.includes('AS message_id') ||
            sql.includes("type IN ('message_queued', 'message_unqueued')"),
        ),
      ).toHaveLength(3)
      const workers = reads.filter((sql) => sql.includes('substr(payload, 1, 4097)'))
      expect(workers).toHaveLength(1)
      expect(workers[0]).toContain("type = 'replaced_by'")
      expect(workers[0]).toContain('AND session_id = ?')
      expect(workers[0]).toContain('ORDER BY generation DESC, ordinal DESC LIMIT 2')
      const moves = reads.filter((sql) => sql.includes("THEN json_type(payload, '$.move') END"))
      expect(moves).toHaveLength(1)
      expect(moves[0]).toContain("type = 'question_asked'")
      expect(moves[0]).toContain('ORDER BY ordinal DESC LIMIT 1')
      for (const sql of reads) {
        const from = [...sql.matchAll(/INDEXED BY events_(?:fold|kind_owner)_idx/g)].length
        // ⚑ Each FROM that names the index repeats the term beside it.
        expect(sql.split(FOLD_TERM).length - 1, sql.slice(0, 120)).toBe(from)
      }
    })

    it('⚑ the control: a list that is not the index’s cannot be read through it', () => {
      const reordered = [...FOLD_EVENT_TYPES]
        .reverse()
        .map((type) => `'${type}'`)
        .join(', ')
      expect(() =>
        db.prepare(
          `SELECT ordinal FROM events INDEXED BY events_fold_idx
            WHERE type IN (${reordered}) AND session_id = ? AND generation = ?
            ORDER BY ordinal`,
        ),
      ).toThrow(/no query solution/)
      // …and the same statement with the index's own list prepares.
      expect(() =>
        db.prepare(
          `SELECT ordinal FROM events INDEXED BY events_fold_idx
            WHERE ${FOLD_TERM} AND session_id = ? AND generation = ?
            ORDER BY ordinal`,
        ),
      ).not.toThrow()
    })
  })

  describe('§2 · SQLite reads each of them through it', () => {
    it('each indexed read uses its declared event range', () => {
      const reads = throughTheIndex()
      const stops = stopSeeks()
      for (const sql of [...reads, ...stops]) {
        const named = [...new Set([...sql.matchAll(/@([A-Za-z_]\w*)/g)].map((one) => one[1]))]
        const args: unknown[] = []
        if (named.length > 0) args.push(Object.fromEntries(named.map((name) => [name, null])))
        args.push(...(sql.match(/\?/g) ?? []).map(() => null))
        const details = (
          db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as { detail: string }[]
        ).map((one) => one.detail)
        if (sql.includes('AS message_id'))
          expect(details.join('\n')).not.toContain('USE TEMP B-TREE')
        const plan = details.filter((detail) => /^(SEARCH|SCAN) (events|e)(?: |$)/.test(detail))
        expect(plan.length, sql.slice(0, 120)).toBeGreaterThan(0)
        if (stops.includes(sql))
          expect(plan, sql.slice(0, 120)).toHaveLength(sql.includes('UNION ALL') ? 2 : 1)
        for (const detail of plan) {
          if (stops.includes(sql)) {
            expect(detail, sql.slice(0, 120)).toMatch(
              /^SEARCH events USING (?:COVERING )?INDEX events_kind_owner_idx \(type=\? AND session_id=\? AND generation=\?(?: AND ordinal>\?)?\)$/,
            )
          } else if (sql.includes('AS first_listed') && detail.startsWith('SEARCH e ')) {
            // The schedule levels' compaction time reads its conversation's own index.
            expect(detail, sql.slice(0, 120)).toMatch(/^SEARCH e USING INDEX events_session_idx /)
          } else if (detail.includes(ROUTED_STATUS_INDEX.name)) {
            // The routed scan finds the status rows its fold acts on by rowid from their index.
            expect(sql, sql.slice(0, 120)).toContain('SELECT rowid AS row, ordinal')
            expect(detail, sql.slice(0, 120)).toBe(
              `SEARCH events USING INDEX ${ROUTED_STATUS_INDEX.name} (session_id=? AND generation=?)`,
            )
          } else if (sql.includes('events_kind_owner_idx')) {
            expect(detail, sql.slice(0, 120)).toMatch(
              /^SEARCH (events|e) USING (?:COVERING )?INDEX events_kind_owner_idx /,
            )
          } else {
            expect(detail, sql.slice(0, 120)).toMatch(
              /^SEARCH (events|e) USING INDEX events_fold_idx /,
            )
          }
        }
      }
    })
  })
})
