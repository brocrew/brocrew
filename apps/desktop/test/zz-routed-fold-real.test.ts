import Database from 'better-sqlite3'
import { describe, it } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { FOLD_TYPE_LIST } from '../src/main/db/fold-index'
import { rowsUnreadOnce } from '../src/shared/rows-unread'

/**
 * A scratch bench, not committed: whole routed-requests folds of the conversations with the most
 * fold rows, on a read-only copy of a real database, with the time each statement took.
 */
const file = process.env.BENCH_DB ?? ''
const top = Number(process.env.BENCH_TOP ?? 15)
const passes = Number(process.env.BENCH_PASSES ?? 2)
const label = process.env.BENCH_LABEL ?? 'run'

describe('real bench', () => {
  it('times whole folds', () => {
    if (file === '') throw new Error('BENCH_DB names no file')
    const db = new Database(file, { readonly: true, fileMustExist: true })
    db.pragma('query_only = ON')
    const sessions = db
      .prepare(
        `SELECT session_id AS id, count(*) AS n,
                sum(type = 'status') AS statuses
           FROM events INDEXED BY events_kind_owner_idx
          WHERE type IN (${FOLD_TYPE_LIST}) GROUP BY session_id ORDER BY n DESC LIMIT ?`,
      )
      .all(top) as { id: string; n: number; statuses: number }[]
    const per = new Map<string, { ms: number; calls: number }>()
    const timed = new Proxy(db, {
      get(database, key) {
        if (key === 'prepare')
          return (sql: string) => {
            const statement = database.prepare(sql)
            const name = sql.replace(/\s+/g, ' ').trim().slice(0, 70)
            return new Proxy(statement, {
              get(native, method) {
                const value: unknown = Reflect.get(native, method, native)
                if (typeof value !== 'function') return value
                if (method === 'iterate')
                  return function* (...args: unknown[]) {
                    const t = performance.now()
                    let spent = 0
                    const rows = (value as (...a: unknown[]) => Iterable<unknown>).apply(native, args)
                    const iterator = rows[Symbol.iterator]()
                    for (;;) {
                      const step = performance.now()
                      const next = iterator.next()
                      spent += performance.now() - step
                      if (next.done) break
                      yield next.value
                    }
                    void t
                    const one = per.get(name) ?? { ms: 0, calls: 0 }
                    per.set(name, { ms: one.ms + spent, calls: one.calls + 1 })
                  }
                if (method === 'get' || method === 'all' || method === 'run')
                  return (...args: unknown[]) => {
                    const t = performance.now()
                    const result = (value as (...a: unknown[]) => unknown).apply(native, args)
                    const one = per.get(name) ?? { ms: 0, calls: 0 }
                    per.set(name, { ms: one.ms + performance.now() - t, calls: one.calls + 1 })
                    return result
                  }
                return value.bind(native)
              },
            })
          }
        const value: unknown = Reflect.get(database, key, database)
        return typeof value === 'function' ? value.bind(database) : value
      },
    }) as unknown as Database.Database
    const out: unknown[] = []
    for (let pass = 0; pass < passes; pass += 1) {
      for (const one of sessions) {
        per.clear()
        const store = createSessionStore(timed)
        const t = performance.now()
        const answer = store.routedRequestsOf(one.id, rowsUnreadOnce())
        const ms = performance.now() - t
        const statements = [...per.entries()]
          .map(([name, v]) => ({ name, ms: Math.round(v.ms), calls: v.calls }))
          .sort((a, b) => b.ms - a.ms)
          .slice(0, 3)
        out.push({ label, pass, id: one.id, foldRows: one.n, statuses: one.statuses, answers: answer.length, ms: Math.round(ms), statements })
      }
    }
    for (const line of out) console.log('BENCH ' + JSON.stringify(line))
    db.close()
  }, 3_600_000)
})
