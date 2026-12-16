import Database from 'better-sqlite3'
import { execFileSync } from 'node:child_process'
import { describe, it } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { FOLD_TERM } from '../src/main/db/fold-index'
import { ROUTED_REQUEST_EVENT_TYPES } from '../src/shared/routed-request-events'
import { rowsUnreadOnce } from '../src/shared/rows-unread'

/**
 * A scratch bench, not committed. On a read-only copy of a real database it times, for the
 * conversations with the most status rows, the whole routed-requests fold and the one statement
 * that picks its rows, the statement as it is and variants of it, interleaved.
 */
const file = process.env.BENCH_DB ?? ''
const top = Number(process.env.BENCH_TOP ?? 12)
const passes = Number(process.env.BENCH_PASSES ?? 3)
// With BENCH_EVICT the file's pages are dropped from the OS cache (its own pages only) before each
// timing, so each one is as cold as the app's first read after the cache moved on.
const evict = process.env.BENCH_EVICT === '1'
const cold = (): void => {
  if (evict)
    execFileSync('dd', [`if=${file}`, 'iflag=nocache', 'count=0', 'status=none'], { stdio: 'ignore' })
}

const TYPES = ROUTED_REQUEST_EVENT_TYPES.map((type) => `'${type}'`).join(', ')
const STATUS = `CASE WHEN type = 'status' THEN
          CASE WHEN json_valid(payload) AND json_type(payload) = 'object'
               THEN json_extract(payload, '$.state') IN ('ended', 'errored')
               ELSE 1 END
          ELSE 1 END`
const FLOOR = `(SELECT min(ordinal) FROM events INDEXED BY events_kind_owner_idx
                          WHERE ${FOLD_TERM} AND session_id = @session AND generation = @generation
                            AND type IN ('request_routed', 'question_asked'))`
const LAUNCH = `(SELECT max(ordinal) FROM events INDEXED BY events_kind_owner_idx
                            WHERE ${FOLD_TERM} AND session_id = @session AND generation = @generation
                              AND type = 'launched' AND ordinal < ${FLOOR})`
const HEAD = `SELECT rowid AS row, ordinal, type FROM events INDEXED BY events_kind_owner_idx
      WHERE ${FOLD_TERM} AND session_id = @session AND generation = @generation
        AND type IN (${TYPES})`
const BOUND = `(ordinal >= ${FLOOR} OR ordinal = ${LAUNCH})`
const variants: Record<string, string> = {
  base: `${HEAD} AND ${STATUS} AND ${BOUND} ORDER BY ordinal`,
  // The ordinal bound first: a status row below the floor is not read for its payload.
  boundFirst: `${HEAD} AND ${BOUND} AND ${STATUS} ORDER BY ordinal`,
  // As a read-only connection runs it (the window worker): the hint is stripped, SQLite plans.
  unhinted: `${HEAD} AND ${STATUS} AND ${BOUND} ORDER BY ordinal`.replace(/\s+INDEXED\s+BY\s+\w+/g, ''),
  // Not asked for status rows at all, to see what the status payload reads cost.
  noStatusRows: `${HEAD} AND type != 'status' AND ${BOUND} ORDER BY ordinal`,
}

describe('real bench', () => {
  it('times whole folds and the key statement', () => {
    if (file === '') throw new Error('BENCH_DB names no file')
    const db = new Database(file, { readonly: true, fileMustExist: true })
    db.pragma('query_only = ON')
    const t0 = performance.now()
    const sessions = db
      .prepare(
        `SELECT session_id AS id, count(*) AS statuses
           FROM events INDEXED BY events_kind_owner_idx
          WHERE type = 'status' GROUP BY session_id ORDER BY statuses DESC LIMIT ?`,
      )
      .all(top) as { id: string; statuses: number }[]
    console.log('BENCH ranked', sessions.length, 'conversations in', Math.round(performance.now() - t0), 'ms')
    const byRoutedRows = db
      .prepare(
        `SELECT session_id AS id, count(*) AS statuses
           FROM events INDEXED BY events_kind_owner_idx
          WHERE type IN (${TYPES}) AND type != 'status' GROUP BY session_id
          ORDER BY statuses DESC LIMIT ?`,
      )
      .all(Number(process.env.BENCH_TOP_ROUTED ?? 8)) as { id: string; statuses: number }[]
    for (const one of byRoutedRows)
      if (!sessions.some((known) => known.id === one.id)) sessions.push(one)
    console.log('BENCH conversations', sessions.length)
    const generationOf = db.prepare('SELECT active FROM derived_generation WHERE session_id = ?')
    const statements = Object.fromEntries(
      Object.entries(variants).map(([name, sql]) => [name, db.prepare(sql)]),
    )
    for (let pass = 0; pass < passes; pass += 1) {
      for (const one of sessions) {
        const generation = (generationOf.get(one.id) as { active: number } | undefined)?.active ?? 0
        const line: Record<string, unknown> = { pass, id: one.id, statuses: one.statuses, evict }
        // The whole fold through the store, as the app calls it.
        const store = createSessionStore(db)
        cold()
        let t = performance.now()
        const answer = store.routedRequestsOf(one.id, rowsUnreadOnce())
        line.foldMs = Math.round(performance.now() - t)
        line.requests = answer.length
        // The statement and its variants, in a rotating order so none is always the first.
        const names = Object.keys(statements)
        const order = names.map((_, i) => names[(i + pass) % names.length]!)
        const rowsOf: Record<string, number> = {}
        let baseRows: { row: number; type: string }[] = []
        for (const name of order) {
          cold()
          t = performance.now()
          const rows = statements[name]!.all({ session: one.id, generation }) as {
            row: number
            type: string
          }[]
          line[`${name}Ms`] = Math.round(performance.now() - t)
          rowsOf[name] = rows.length
          if (name === 'base') baseRows = rows
        }
        // What the fold then reads for each row the statement picked.
        const payload = db.prepare('SELECT payload, created_at FROM events WHERE rowid = ?')
        cold()
        t = performance.now()
        for (const row of baseRows) if (row.type !== 'launched') payload.get(row.row)
        line.payloadsMs = Math.round(performance.now() - t)
        line.rows = rowsOf
        console.log('BENCH ' + JSON.stringify(line))
      }
    }
    db.close()
  }, 3_600_000)
})
