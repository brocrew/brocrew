import type { AppDatabase, AppStatement } from './connection'

type Rows = Iterable<Record<string, unknown>>

/** Prepared on the first call and kept; a preparation that throws is tried again on the next. */
export function preparedOnFirstUse<T>(prepare: () => T): () => T {
  let prepared: T | undefined
  return () => (prepared ??= prepare())
}

/** Whether the schema holds this table, index or trigger now. */
export function inTheSchema(
  db: AppDatabase,
  type: 'table' | 'index' | 'trigger',
  name: string,
): boolean {
  return (
    db.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?').get(type, name) !==
    undefined
  )
}

/** `target`'s own member, bound to it when it is a method. */
export function itsOwn(target: object, key: string | symbol): unknown {
  const value: unknown = Reflect.get(target, key, target)
  return typeof value === 'function' ? value.bind(target) : value
}

/** `db` with `prepare` in place of its own; every other member is its own. */
export function preparingWith(
  db: AppDatabase,
  prepare: (sql: string) => AppStatement,
): AppDatabase {
  return new Proxy(db, {
    get: (target, key) => (key === 'prepare' ? prepare : itsOwn(target, key)),
  })
}

/** `statement` with `members` in place of its own of those names. */
export function statementWith(
  statement: AppStatement,
  members: Readonly<Record<string, unknown>>,
): AppStatement {
  return new Proxy(statement, {
    get: (target, key) =>
      typeof key === 'string' && Object.hasOwn(members, key) ? members[key] : itsOwn(target, key),
  })
}

/** `all`, `iterate` and `get` that return what `rows` gives for the same arguments. */
export function readsFrom(rows: (args: unknown[]) => Rows) {
  return {
    all: (...args: unknown[]) => Array.from(rows(args)),
    iterate: (...args: unknown[]) => rows(args),
    get: (...args: unknown[]) => {
      for (const row of rows(args)) return row
      return undefined
    },
  }
}

/**
 * `db` with each SQL function registered once, by name, and answered by the newest one given for that
 * name: a store's functions may hold what only its own read knows, such as whether it was cancelled.
 * Registering one again expires every statement of the connection, after a walk over all of them.
 */
export function registeringOnce(db: AppDatabase): AppDatabase {
  const newest = new Map<string, (...args: unknown[]) => unknown>()
  const register = (name: string, ...rest: unknown[]): AppDatabase => {
    const known = newest.has(name)
    newest.set(name, rest.at(-1) as (...args: unknown[]) => unknown)
    if (!known) {
      const answer = (...args: unknown[]): unknown => newest.get(name)!(...args)
      // SQLite is told how many values a function takes by the length of the one registered.
      Object.defineProperty(answer, 'length', { value: newest.get(name)!.length })
      Reflect.apply(db.function, db, [name, ...rest.slice(0, -1), answer])
    }
    return db
  }
  return new Proxy(db, {
    get: (target, key) => (key === 'function' ? register : itsOwn(target, key)),
  })
}
