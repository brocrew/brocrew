import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import type { AppDatabase } from '../src/main/db/connection'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import { aFilesWorkspace } from './helpers/a-given-task-told'

/**
 * A read-only worker drops index hints, so SQLite plans its statements alone. The lookup of a
 * closed turn's end must still go through the turn: through the conversation's ordinal index a
 * long conversation would be read whole for each turn it ends.
 */
afterEach(() => vi.restoreAllMocks())

it('the window reader finds a turn’s end through the turn, with no hint to steer it', () => {
  const f = aFilesWorkspace()
  const engine = new WindowReadEngine(f.file)
  onTestFinished(() => engine.close())
  const db = (engine as unknown as { db: AppDatabase }).db
  const prepare = db.prepare.bind(db)
  const prepared: string[] = []
  vi.spyOn(db, 'prepare').mockImplementation((sql) => {
    prepared.push(sql)
    return prepare(sql)
  })
  engine.read({ kind: 'reconciliation-owners' })
  const turnEnd = prepared.find(
    (sql) => sql.includes('turn_id = ?') && sql.includes("type IN ('turn', 'work_interrupted')"),
  )
  expect(turnEnd).toBeDefined()
  expect(turnEnd).not.toMatch(/INDEXED\s+BY/i)
  const plan = (
    prepare(`EXPLAIN QUERY PLAN ${turnEnd}`).all('fictional', 0, 'fictional-turn', 41) as {
      detail: string
    }[]
  ).map((row) => row.detail)
  expect(plan.join(' / ')).toContain('events_turn_idx')
})
