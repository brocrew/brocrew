import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  openDatabase,
  type AppDatabase,
} from '../src/main/database/sqlite/lifecycle/connection'
import {
  createSqliteWorkspaceLifecycle,
} from '../src/main/database/sqlite/lifecycle/workspace-lifecycle'

const roots: string[] = []
const connections: AppDatabase[] = []
afterEach(() => {
  for (const db of connections.splice(0)) if (db.open) db.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function fixture(sql: string, enabled: boolean) {
  const folder = mkdtempSync(join(tmpdir(), 'fictional-d6-migration-'))
  roots.push(folder)
  mkdirSync(join(folder, 'meta'))
  writeFileSync(
    join(folder, 'meta/_journal.json'),
    JSON.stringify({
      version: '7',
      dialect: 'sqlite',
      entries: [{ idx: 0, version: '6', when: 1, tag: '0000_fictional', breakpoints: true }],
    }),
  )
  writeFileSync(join(folder, '0000_fictional.sql'), sql)
  const db = openDatabase(':memory:')
  connections.push(db)
  db.pragma(enabled ? 'foreign_keys = ON' : 'foreign_keys = OFF')
  const lifecycle = createSqliteWorkspaceLifecycle(db, {
    startEventRetention: () => {
      throw new Error('No retention sweep during workspace migration')
    },
    drainReaders: async () => {},
  })
  return { db, folder, lifecycle }
}

it.each([true, false])(
  'applies migrations and restores the prior foreign-key state %s',
  async (enabled) => {
    const { db, folder, lifecycle } = fixture('CREATE TABLE kept(id INTEGER PRIMARY KEY);', enabled)
    await expect(lifecycle.applyMigrations(folder)).resolves.toBeUndefined()
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name='kept'").get()).toEqual({
      name: 'kept',
    })
    expect(db.pragma('foreign_keys', { simple: true })).toBe(enabled ? 1 : 0)
    expect(db.inTransaction).toBe(false)
    expect(db.open).toBe(true)
  },
)

it.each([true, false])(
  'rejects a failed migration and restores the prior foreign-key state %s',
  async (enabled) => {
    const { db, folder, lifecycle } = fixture(
      'CREATE TABLE kept(id INTEGER PRIMARY KEY);\n--> statement-breakpoint\nINSERT INTO fictional_missing_table VALUES(1);',
      enabled,
    )
    await expect(lifecycle.applyMigrations(folder)).rejects.toThrow()
    expect(db.pragma('foreign_keys', { simple: true })).toBe(enabled ? 1 : 0)
    expect(db.inTransaction).toBe(false)
    expect(db.open).toBe(true)
  },
)
