import { fileURLToPath } from 'node:url'
import { applyMigrations } from '../src/main/db/migrate'
import Database from 'better-sqlite3'
import { expect, it } from 'vitest'

it('keeps existing daily rows unchanged when hourly repetition is added', () => {
  const db = new Database(':memory:')
  const migrations = fileURLToPath(new URL('../src/main/db/migrations', import.meta.url))
  try {
    applyMigrations(db, migrations)
    db.exec('ALTER TABLE scheduled_work DROP COLUMN every_hours')
    db.exec('ALTER TABLE scheduled_work DROP COLUMN hourly_due_at')
    db.prepare(
      `INSERT INTO scheduled_work
      (id, kind, sender, title, body, next_due_at, daily_at, last_due_at, delivered_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'daily',
      'reminder',
      'sender',
      'Morning',
      'Read notes',
      1797048000000,
      '06:00',
      1796961600000,
      1796961600010,
    )
    const before = db.prepare('SELECT * FROM scheduled_work').get()
    applyMigrations(db, migrations)
    const { every_hours, hourly_due_at, ...after } = db
      .prepare('SELECT * FROM scheduled_work')
      .get() as Record<string, unknown>
    expect(every_hours).toBeNull()
    expect(hourly_due_at).toBeNull()
    expect(after).toEqual(before)
  } finally {
    db.close()
  }
})
