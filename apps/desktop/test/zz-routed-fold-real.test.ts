import Database from 'better-sqlite3'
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
    const generationOf = db.prepare('SELECT active FROM derived_generation WHERE session_id = ?')
    const statements = Object.fromEntries(
      Object.entries(variants).map(([name, sql]) => [name, db.prepare(sql)]),
    )
    for (let pass = 0; pass < passes; pass += 1) {
      for (const one of sessions) {
        const generation = (generationOf.get(one.id) as { active: number } | undefined)?.active ?? 0
        const line: Record<string, unknown> = { pass, id: one.id, statuses: one.statuses }
        // The whole fold through the store, as the app calls it.
        const store = createSessionStore(db)
        let t = performance.now()
        const answer = store.routedRequestsOf(one.id, rowsUnreadOnce())
        line.foldMs = Math.round(performance.now() - t)
        line.requests = answer.length
        // The statement and its variants, in a rotating order so none is always the cold one.
        const names = Object.keys(statements)
        const order = names.map((_, i) => names[(i + pass) % names.length]!)
        const rowsOf: Record<string, number> = {}
        for (const name of order) {
          t = performance.now()
          const rows = statements[name]!.all({ session: one.id, generation })
          line[`${name}Ms`] = Math.round(performance.now() - t)
          rowsOf[name] = rows.length
        }
        line.rows = rowsOf
        console.log('BENCH ' + JSON.stringify(line))
      }
    }
    db.close()
  }, 3_600_000)
})
