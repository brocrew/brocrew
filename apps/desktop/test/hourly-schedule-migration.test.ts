import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { expect, it } from 'vitest'

it('keeps existing daily rows unchanged when hourly repetition is added', () => {
  const db = new Database(':memory:')
  const migration = (file: string) =>
    readFileSync(new URL(`../src/main/db/migrations/${file}`, import.meta.url), 'utf8')
  try {
    db.exec(migration('0039_scheduled_work.sql'))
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
    db.exec(migration('0040_hourly_scheduled_work.sql'))
    const { every_hours, ...after } = db.prepare('SELECT * FROM scheduled_work').get() as Record<
      string,
      unknown
    >
    expect(every_hours).toBeNull()
    expect(after).toEqual(before)
  } finally {
    db.close()
  }
})
