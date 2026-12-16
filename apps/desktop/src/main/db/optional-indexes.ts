import type { AppDatabase, AppStatement } from './connection'

const hint = /\s+INDEXED\s+BY\s+[A-Za-z_]\w*/gi
const rejectedHint = (error: unknown): boolean =>
  error instanceof Error &&
  'code' in error &&
  error.code === 'SQLITE_ERROR' &&
  /no such index:|no query solution/.test(error.message)

/**
 * Starts a statement a worker may send with its index hint. The two fold reads that name the kind
 * index (routed requests, raised questions) walk every fold row of a conversation, payload
 * included, when SQLite plans them itself, which is most of a cold listing read. A missing or
 * dropped index still falls back to the statement without its hint.
 */
export const WORKER_KEEPS_ITS_HINT = '/* worker keeps its index hint */ '

/** Workers leave planning to SQLite, except for statements that start with the mark above. */
export function withOptionalIndexes(db: AppDatabase): AppDatabase {
  return new Proxy(db, {
    get(database, key) {
      if (key === 'prepare')
        return (sql: string) => {
          const unhinted = sql.replace(hint, '')
          if (unhinted === sql || (database.readonly && !sql.startsWith(WORKER_KEEPS_ITS_HINT)))
            return database.prepare(unhinted)
          let statement: AppStatement
          try {
            statement = database.prepare(sql)
          } catch (error) {
            if (rejectedHint(error)) return database.prepare(unhinted)
            throw error
          }
          // SQLite can recompile a prepared read after another connection drops an index.
          return new Proxy(statement, {
            get(_native, method) {
              if (method === 'iterate')
                return function* (...args: unknown[]) {
                  let yielded = false
                  try {
                    for (const row of statement.iterate(...args)) {
                      yielded = true
                      yield row
                    }
                  } catch (error) {
                    if (yielded || !rejectedHint(error)) throw error
                    statement = database.prepare(unhinted)
                    yield* statement.iterate(...args)
                  }
                }
              if (method === 'all' || method === 'get')
                return (...args: unknown[]) => {
                  try {
                    return statement[method](...args)
                  } catch (error) {
                    if (!rejectedHint(error)) throw error
                    statement = database.prepare(unhinted)
                    return statement[method](...args)
                  }
                }
              const value: unknown = Reflect.get(statement, method, statement)
              return typeof value === 'function' ? value.bind(statement) : value
            },
          })
        }
      const value: unknown = Reflect.get(database, key, database)
      return typeof value === 'function' ? value.bind(database) : value
    },
  })
}
