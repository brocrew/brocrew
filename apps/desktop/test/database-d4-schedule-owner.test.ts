import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSqliteScheduleAttempts } from '../src/main/database/sqlite/workspace/schedule-attempts'
import { createScheduleAttemptsOwner, scheduleAttemptsInMemory } from '../src/main/database/sqlite/workspace/schedule-attempts-owner'
import type { WakeAdmissionPlan } from '../src/shared/schedule-wake-admission'
import type { RunOwed } from '../src/main/runtime/host-split/schedule-planning'

const roots: string[] = []
const databases: AppDatabase[] = []
afterEach(() => {
  for (const database of databases.splice(0)) if (database.open) database.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'brocrew-d4-schedule-'))
  roots.push(root)
  const database = openDatabase(join(root, 'brobot2.sqlite'))
  databases.push(database)
  applyMigrations(database, join(__dirname, '../src/main/db/migrations'))
  return { database, owner: createSqliteScheduleAttempts(database) }
}
const admission: WakeAdmissionPlan = {
  state: [{ key: 'job', revision: 'revision', attempted: false }],
  requests: [{ key: 'job', revision: 'revision', startAt: 1 }],
  startAt: 1,
}
const run: RunOwed = { job: 'job', making: 'making', runAt: 5, startAt: 1, unanswered: 2 }
const words = [{ id: 'notice', of: 'making', said: true }] as const

describe('the one schedule book owner', () => {
  it.each(['memory', 'sqlite'] as const)(
    '%s keeps an explicit replacement when later commands read the book',
    async (backend) => {
      const owner = backend === 'memory' ? scheduleAttemptsInMemory() : setup().owner
      await owner.recordTold('first', words, 1)
      const replacement = await owner.read()
      await owner.write(replacement)
      expect(await owner.read()).toEqual(replacement)
      await owner.markResetUnrecorded('second', 2)
      expect((await owner.of('first')).told).toEqual(words)
      expect((await owner.of('second')).resetUnmarkedAt).toBe(2)
      if (backend === 'memory')
        expect((await scheduleAttemptsInMemory().read()).conversations).toEqual({})
    },
  )

  it('admits independent starts together without losing the first conversation', async () => {
    const { database, owner } = setup()
    const first = owner.reserveStart('first', admission, [run], 2)
    const second = owner.reserveStart('second', admission, [run], 3)
    await Promise.all([first, second])
    expect((await owner.of('first')).admittedAt).toBe(2)
    expect((await owner.of('second')).admittedAt).toBe(3)
    const reopened = createSqliteScheduleAttempts(database)
    expect(await reopened.read()).toEqual(await owner.read())
  })

  it('keeps required reservation state unchanged when the transaction fails', async () => {
    const { database, owner } = setup()
    await owner.recordTold('first', words, 1)
    const before = await owner.read()
    database.exec(`CREATE TRIGGER reject_schedule BEFORE INSERT ON schedule_attempt
      BEGIN SELECT RAISE(ABORT, 'cannot reserve'); END`)
    await expect(owner.reserveStart('second', admission, [run], 2)).rejects.toThrow('cannot reserve')
    expect(await owner.read()).toEqual(before)
    expect(await createSqliteScheduleAttempts(database).read()).toEqual(before)
  })

  it('retains an ordinary dirty notice and flushes it with a later independent start', async () => {
    const { database, owner } = setup()
    await owner.read()
    database.exec(`CREATE TRIGGER reject_schedule BEFORE INSERT ON schedule_attempt
      BEGIN SELECT RAISE(ABORT, 'cannot note'); END`)
    await expect(owner.recordTold('first', words, 1)).rejects.toThrow('cannot note')
    expect((await owner.of('first')).told).toEqual(words)
    expect((await createSqliteScheduleAttempts(database).read()).conversations).toEqual({})
    database.exec('DROP TRIGGER reject_schedule')
    await owner.reserveStart('second', admission, [run], 2)
    const reopened = createSqliteScheduleAttempts(database)
    expect((await reopened.of('first')).told).toEqual(words)
    expect((await reopened.of('second')).admittedAt).toBe(2)
  })

  it('keeps a failed release recorded as made and does not undo another conversation', async () => {
    const { database, owner } = setup()
    const before = await owner.reserveStart('first', admission, [run], 2)
    await owner.reserveStart('second', admission, [run], 3)
    database.exec(`CREATE TRIGGER reject_schedule BEFORE UPDATE ON schedule_attempt
      BEGIN SELECT RAISE(ABORT, 'cannot release'); END`)
    await expect(owner.releaseStart('first', before, 4)).rejects.toThrow('cannot release')
    expect((await owner.of('first')).admittedAt).toBe(2)
    expect((await owner.of('second')).admittedAt).toBe(3)
    database.exec('DROP TRIGGER reject_schedule')
    await owner.releaseStart('first', before, 4)
    expect((await owner.of('first')).admittedAt).toBeNull()
    expect((await owner.of('second')).admittedAt).toBe(3)
  })

  it('combines latest same-conversation notices and reset facts without replacing a captured record', async () => {
    const { owner } = setup()
    const telling = owner.recordTold('first', words, 1)
    const resetting = owner.markResetUnrecorded('first', 2)
    const tellingAgain = owner.recordTold('first', words, 3)
    await Promise.all([telling, resetting, tellingAgain])
    const kept = await owner.of('first')
    expect(kept.told).toEqual(words)
    expect(kept.resetUnmarkedAt).toBe(2)
  })

  it('preserves a person-made start and bounds the notices retained in memory', async () => {
    const owner = scheduleAttemptsInMemory()
    await owner.recordExternalStart('first', admission, [run], 2)
    await owner.settleNotices('first', Array.from({ length: 5001 }, (_, id) => ({
      id: String(id), of: 'making', said: false,
    })), 3)
    const kept = await owner.of('first')
    expect(kept.runs['making']).toEqual({ runAt: 5, startedAt: 2, unanswered: 1 })
    expect(kept.told).toHaveLength(5000)
    expect(kept.told[0]?.id).toBe('1')
    await owner.forgetConversations(['first'])
    expect((await owner.read()).conversations).toEqual({})
  })

  it('reports an unreadable initial book once and retains the original empty run fallback', async () => {
    const owner = createScheduleAttemptsOwner(() => { throw new Error('unreadable') }, () => {})
    await expect(owner.read()).rejects.toThrow('unreadable')
    expect((await owner.of('first')).admittedAt).toBeNull()
    await owner.markResetUnrecorded('first', 4)
    expect((await owner.of('first')).resetUnmarkedAt).toBe(4)
  })
})
