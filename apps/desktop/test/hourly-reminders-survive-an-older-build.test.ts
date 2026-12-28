import { finishedCheckpoint } from './recovery/lib/finished-checkpoint'
import { couldBeOffered } from '../src/main/recovery/checkpoint-found'
import { createRecoveryService } from '../src/main/recovery/coordinator'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDatabase, openReadOnlyDatabase, type AppDatabase } from '../src/main/db/connection'
import { openWorkspaceDatabase } from '../src/main/db/open-workspace-database'
import { openOrRefuse } from '../src/main/db/newer-database'
import { buildLineage, type BuildMigration } from '../src/main/recovery/database-facts'
import { createSessionStore } from '../src/main/db/session-store'
import { ScheduledWork } from '../src/main/runtime/host-split/scheduled-work'
import { createIntlCalendar } from '../src/shared/schedule-wake'

const migrations = fileURLToPath(new URL('../src/main/db/migrations', import.meta.url))
const HOUR = 3_600_000
const START = Date.UTC(2026, 11, 1, 5)
let build: readonly BuildMigration[]
let root: string | undefined
const databases: AppDatabase[] = []
beforeAll(async () => {
  build = await buildLineage(migrations)
})
afterEach(() => {
  for (const db of databases.splice(0)) if (db.open) db.close()
  if (root !== undefined) rmSync(root, { recursive: true, force: true })
  root = undefined
})

function fixture() {
  root = mkdtempSync(join(tmpdir(), 'hourly-round-trip-'))
  const file = join(root, 'brobot2.sqlite')
  let now = START
  const open = () => {
    const db = openWorkspaceDatabase({
      file,
      folder: root!,
      existing: false,
      migrationsFolder: migrations,
      build,
    })
    databases.push(db)
    const store = createSessionStore(db, () => now)
    const unexpected = (): never => {
      throw new Error('A person reminder needs no conversation delivery')
    }
    const engine = new ScheduledWork(() => store, {
      now: () => now,
      calendar: () => createIntlCalendar('UTC'),
      closed: () => false,
      resolve: (name) => name,
      currentConversation: (id) => id,
      name: (id) => id,
      named: (id) => id,
      conversationLine: unexpected,
      held: () => null,
      canWrite: () => true,
      changed: () => {},
      workChanged: () => {},
      checkSchedule: () => {},
      ledger: unexpected,
      // Cancelling one tells the conversation that made it.
      tell: async () => ({ delivery: 'held' }),
      tellNow: unexpected,
      isArchived: () => false,
      brief: unexpected,
      give: unexpected,
      admit: (_, record) => record(),
      wake: async () => true,
    })
    return { db, engine }
  }
  const first = open()
  for (const [id, dailyAt, everyHours, dueAt] of [
    ['daily', '06:00', null, START + HOUR],
    ['hourly', null, 2, START + 2 * HOUR],
  ] as const) {
    createSessionStore(first.db, () => START)
      .scheduledWork()
      .add({
        id,
        kind: 'reminder',
        sender: 'fictional-sender',
        recipient: null,
        parent: null,
        title: id,
        text: id,
        nextDueAt: dueAt,
        dailyAt,
        everyHours,
      })
  }
  // Initialize the current build's persisted scheduling state before a downgrade.
  first.engine.settle()
  first.db.close()
  return {
    file,
    folder: root,
    open,
    at: (value: number) => {
      now = value
    },
  }
}

function legacyDelivers(db: AppDatabase, id: string, at: number, next: number | null) {
  // The 0.2.60 store updates named old columns; it does not know the hourly interval.
  db.prepare(
    `UPDATE scheduled_work SET last_due_at = next_due_at, delivered_at = ?,
    reminder_occurrences = json_insert(reminder_occurrences, '$[#]',
      json_object('dueAt', next_due_at, 'deliveredAt', ?, 'needsToast', json('true'))),
    next_due_at = ? WHERE id = ?`,
  ).run(at, at, next, id)
}

it('the exact 0.2.60 startup gate opens after the hourly build without losing rows', () => {
  const f = fixture()
  const old = openDatabase(f.file)
  databases.push(old)
  // The numbered lineage must be unchanged before the old build's migration check runs.
  expect(old.prepare('SELECT count(*) AS n FROM __drizzle_migrations').get()).toEqual({ n: 40 })
  expect(() => openOrRefuse(old, build.slice(0, 40), { folder: f.folder })).not.toThrow()
  expect(old.prepare('SELECT id FROM scheduled_work ORDER BY id').all()).toEqual([
    { id: 'daily' },
    { id: 'hourly' },
  ])
  expect(old.prepare("SELECT daily_at FROM scheduled_work WHERE id = 'daily'").get()).toEqual({
    daily_at: '06:00',
  })
  expect(old.prepare("SELECT every_hours FROM scheduled_work WHERE id = 'hourly'").get()).toEqual({
    every_hours: 2,
  })
})

it('new, old one-off delivery, then new resumes hourly repetition and keeps daily repetition', () => {
  const f = fixture()
  const old = openDatabase(f.file)
  databases.push(old)
  legacyDelivers(old, 'hourly', START + 2 * HOUR, null)
  legacyDelivers(old, 'daily', START + 2 * HOUR, START + 25 * HOUR)
  old.close()
  f.at(START + 2 * HOUR + 60_000)
  const fresh = f.open()
  fresh.engine.settle()
  expect(
    fresh.db
      .prepare("SELECT every_hours, next_due_at FROM scheduled_work WHERE id = 'hourly'")
      .get(),
  ).toEqual({ every_hours: 2, next_due_at: START + 4 * HOUR })
  f.at(START + 4 * HOUR)
  fresh.engine.settle()
  expect(fresh.engine.list().find((row) => row.id === 'hourly')).toMatchObject({
    nextDueAt: START + 6 * HOUR,
    lastDelivery: { dueAt: START + 4 * HOUR },
  })
  f.at(START + 25 * HOUR)
  fresh.engine.settle()
  expect(fresh.engine.list().find((row) => row.id === 'daily')).toMatchObject({
    dailyAt: '06:00',
    nextDueAt: START + 49 * HOUR,
  })
})

it('a workspace already stamped by numbered 0040 is made reopenable without losing reminders', () => {
  const f = fixture()
  const stamped = openDatabase(f.file)
  databases.push(stamped)
  stamped.exec('ALTER TABLE scheduled_work DROP COLUMN hourly_due_at')
  stamped.prepare('DELETE FROM __drizzle_migrations WHERE created_at = ?').run(1797050129161)
  stamped
    .prepare('INSERT INTO __drizzle_migrations(hash, created_at) VALUES (?, ?)')
    .run('a76103f748e4551eb72e31acd99a52104cc31f05f0ce8fc2340207dbc280cfb0', 1797050129161)
  stamped.close()
  const repaired = f.open()
  expect(repaired.db.prepare('SELECT count(*) AS n FROM __drizzle_migrations').get()).toEqual({
    n: 40,
  })
  expect(() => openOrRefuse(repaired.db, build.slice(0, 40), { folder: f.folder })).not.toThrow()
  expect(repaired.engine.list()).toHaveLength(2)
  expect(
    repaired.db.prepare("SELECT hourly_due_at FROM scheduled_work WHERE id = 'hourly'").get(),
  ).toEqual({ hourly_due_at: START + 2 * HOUR })
})

it.each([
  'current cancel',
  'old cancel before first delivery',
  'old cancel after an earlier delivery',
])('does not revive an explicit cancellation: %s', (caseName) => {
  const f = fixture()
  const current = f.open()
  if (caseName.endsWith('earlier delivery')) {
    f.at(START + 2 * HOUR)
    current.engine.settle()
  }
  if (caseName === 'current cancel') expect(current.engine.cancel('hourly', null)).toBe(true)
  else current.db.prepare("UPDATE scheduled_work SET next_due_at = NULL WHERE id = 'hourly'").run()
  current.db.close()
  f.at(START + 6 * HOUR)
  const again = f.open()
  again.engine.settle()
  expect(
    again.db.prepare("SELECT next_due_at FROM scheduled_work WHERE id = 'hourly'").get(),
  ).toEqual({ next_due_at: null })
})

it('keeps refusing a different newer migration instead of retiring it', () => {
  const f = fixture()
  const other = openDatabase(f.file)
  databases.push(other)
  other
    .prepare('INSERT INTO __drizzle_migrations(hash, created_at) VALUES (?, ?)')
    .run('f'.repeat(64), 1797050129162)
  const before = other.prepare('SELECT * FROM __drizzle_migrations').all()
  other.close()
  expect(() => f.open()).toThrow('newer version')
  const unchanged = openDatabase(f.file)
  databases.push(unchanged)
  expect(unchanged.prepare('SELECT * FROM __drizzle_migrations').all()).toEqual(before)
})

it('coalesces one missed hourly run after returning late from an old build', () => {
  const f = fixture()
  const old = openDatabase(f.file)
  databases.push(old)
  legacyDelivers(old, 'hourly', START + 2 * HOUR, null)
  old.close()
  f.at(START + 10 * HOUR)
  const fresh = f.open()
  fresh.engine.settle()
  const hourly = fresh.engine.list().find((row) => row.id === 'hourly')!
  expect(hourly.lastDelivery?.dueAt).toBe(START + 4 * HOUR)
  expect(hourly.nextDueAt).toBe(START + 12 * HOUR)
  expect(hourly.reminderOccurrences.map((one) => one.dueAt)).toEqual([
    START + 2 * HOUR,
    START + 4 * HOUR,
  ])
  fresh.engine.settle()
  expect(fresh.engine.list().find((row) => row.id === 'hourly')?.reminderOccurrences).toHaveLength(
    2,
  )
})

it('does not replay intervals already covered by a late delivery from the old build', () => {
  const f = fixture()
  const old = openDatabase(f.file)
  databases.push(old)
  legacyDelivers(old, 'hourly', START + 7 * HOUR, null)
  old.close()
  f.at(START + 7 * HOUR)
  const fresh = f.open()
  fresh.engine.settle()
  const hourly = fresh.engine.list().find((row) => row.id === 'hourly')!
  expect(hourly.nextDueAt).toBe(START + 8 * HOUR)
  expect(hourly.reminderOccurrences.map((one) => one.dueAt)).toEqual([START + 2 * HOUR])
})

it('offers and restores a checkpoint made by the numbered hourly build', async () => {
  const f = fixture()
  const original = openDatabase(f.file)
  databases.push(original)
  original
    .prepare('INSERT INTO __drizzle_migrations(hash, created_at) VALUES (?, ?)')
    .run('a76103f748e4551eb72e31acd99a52104cc31f05f0ce8fc2340207dbc280cfb0', 1797050129161)
  original.close()
  const copy = await finishedCheckpoint({
    userData: f.folder,
    ownership: 'sole',
    appVersion: '0.2.61',
    build: 'fictional',
    reason: 'first-start-of-release',
    log: () => {},
  })
  expect(couldBeOffered(copy, build)).toBe(true)
  const changed = f.open()
  changed.db.prepare("UPDATE scheduled_work SET title = 'Changed' WHERE id = 'hourly'").run()
  changed.db.close()
  const recovery = createRecoveryService({
    userData: f.folder,
    buildMigrationsFolder: migrations,
    appVersion: '0.2.61',
    build: 'fictional',
    packaged: false,
    ownership: async () => 'sole',
    log: () => {},
  })
  // All checkpoint restores use the existing history-only mode.
  expect(await recovery.restore(copy.manifest.id, () => {})).toMatchObject({ kind: 'history-only' })
  const restored = openReadOnlyDatabase(f.file, 0)
  databases.push(restored)
  expect(
    restored.prepare("SELECT title, every_hours FROM scheduled_work WHERE id = 'hourly'").get(),
  ).toEqual({ title: 'hourly', every_hours: 2 })
  expect(restored.prepare('SELECT count(*) AS n FROM __drizzle_migrations').get()).toEqual({
    n: 41,
  })
})
