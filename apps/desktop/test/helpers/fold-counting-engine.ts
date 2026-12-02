import { onTestFinished, vi } from 'vitest'
import type { AppDatabase } from '../../src/main/db/connection'
import { WindowReadEngine } from '../../src/main/db/window-read-engine'

/** Counts the piece-fold rows walked by statements prepared on `db` from now on. */
export function countFoldRows(db: AppDatabase): { rows: number } {
  const prepare = db.prepare.bind(db)
  const counted = { rows: 0 }
  vi.spyOn(db, 'prepare').mockImplementation((sql) => {
    const statement = prepare(sql)
    if (sql.includes('json_remove')) {
      const iterate = statement.iterate.bind(statement)
      vi.spyOn(statement, 'iterate').mockImplementation(function* (...args) {
        for (const row of iterate(...args)) yield (counted.rows++, row)
      })
    }
    return statement
  })
  return counted
}

/** A window reader whose piece-fold rows are counted, closed when the test ends. */
export function aFoldCountingEngine(file: string, madeBy?: string) {
  const engine = new WindowReadEngine(file, madeBy)
  onTestFinished(() => engine.close())
  return { engine, counted: countFoldRows((engine as unknown as { db: AppDatabase }).db) }
}
