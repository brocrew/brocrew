// Scratch only, never merged: lists every index, trigger and foreign key that touches events.
import { rmSync } from 'node:fs'
import { expect, it } from 'vitest'
import { fixtureDatabase, fixtureFolder } from './lib/host-fixture'

it('lists the events indexes, triggers and foreign keys', () => {
  const folder = fixtureFolder('indexes-')
  const db = fixtureDatabase(folder)
  try {
    const indexes = db
      .prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'events' ORDER BY name`)
      .all() as { name: string; sql: string | null }[]
    console.info(`IDXX events has ${String(indexes.length)} indexes`)
    for (const { name, sql } of indexes)
      console.info(`IDXX ${name} :: ${(sql ?? '(automatic)').replace(/\s+/g, ' ').slice(0, 330)}`)
    const triggers = db
      .prepare(`SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY tbl_name, name`)
      .all() as { name: string; tbl_name: string; sql: string }[]
    for (const t of triggers)
      if (/events/i.test(t.sql) || t.tbl_name === 'events')
        console.info(`IDXX trigger ${t.name} on ${t.tbl_name} :: ${t.sql.replace(/\s+/g, ' ').slice(0, 300)}`)
    const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]
    for (const { name } of tables) {
      const keys = db.pragma(`foreign_key_list(${name})`) as { table: string; from: string; to: string; on_delete: string }[]
      for (const key of keys)
        if (name === 'events' || key.table === 'events')
          console.info(`IDXX foreign key ${name}.${key.from} -> ${key.table}.${key.to} on delete ${key.on_delete}`)
    }
    expect(indexes.length).toBeGreaterThan(0)
  } finally {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  }
})
