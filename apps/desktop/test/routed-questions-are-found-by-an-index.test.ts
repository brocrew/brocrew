import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import {
  createRoutingParentIndex,
  ROUTED_PARENT,
  ROUTED_TO,
} from '../src/main/db/routing-parent-index'
import { createSessionStore } from '../src/main/db/session-store'
import { openWorkspaceDatabase } from '../src/main/db/open-workspace-database'
import { buildLineage } from '../src/main/recovery/database-facts'

const migrations = fileURLToPath(new URL('../src/main/db/migrations', import.meta.url))
let dir: string
let db: AppDatabase
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brobot2-routed-index-'))
  db = openDatabase(join(dir, 'db.sqlite'))
  applyMigrations(db, migrations)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const routed = (askedBy: string, ordinal: number, payload: string, type = 'request_routed') =>
  db
    .prepare(
      'INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at) VALUES (?, ?, 0, ?, ?, ?, 1)',
    )
    .run(`${askedBy}-${ordinal}`, askedBy, ordinal, type, payload)

const found = (parent: string) =>
  (
    db
      .prepare(
        `SELECT DISTINCT session_id AS id FROM events
          WHERE type = 'request_routed' AND ${ROUTED_PARENT} = ?`,
      )
      .all(parent) as { id: string }[]
  )
    .map((row) => row.id)
    .sort()

it('finds who routed to a conversation, skipping unreadable rows and other types, and seeks the index', () => {
  const store = createSessionStore(db)
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) {
    store.create({ id, provider: 'codex', cwd: dir, approvalMode: 'ask', profileId: 'd' })
  }
  routed('a', 1, '{"to":"the-parent","parent":"p"}')
  routed('a', 2, '{"to":"the-parent","parent":"p"}')
  routed('b', 1, '{"to":"the-parent","parent":"p"}')
  routed('c', 1, '{"to":"a-person","parent":null}')
  routed('d', 1, '{')
  routed('e', 1, '{"to":"the-parent","parent":"p"}', 'question_asked')
  routed('f', 1, '{"to":"the-parent","parent":"other"}')
  createRoutingParentIndex(db)
  createRoutingParentIndex(db)

  expect(found('p')).toEqual(['a', 'b'])
  expect(found('other')).toEqual(['f'])
  expect(found('nobody')).toEqual([])
  const plan = db
    .prepare(
      `EXPLAIN QUERY PLAN SELECT DISTINCT session_id FROM events
        WHERE type = 'request_routed' AND ${ROUTED_PARENT} = ?`,
    )
    .all('p') as { detail: string }[]
  expect(plan.map((row) => row.detail).join(' ')).toContain('events_request_parent_idx')
  expect(store.questionsRoutedToAtHand('nobody')).toEqual([])
})

it('who routed to whom reads the same with and without its index, and seeks it when there', () => {
  const store = createSessionStore(db)
  for (const id of ['a', 'b', 'c', 'd', 'e']) {
    store.create({ id, provider: 'codex', cwd: dir, approvalMode: 'ask', profileId: 'd' })
  }
  routed('a', 1, '{"to":"the-parent","parent":"p"}')
  routed('a', 2, '{"to":"the-parent","parent":"p"}')
  routed('b', 1, '{"to":"an-agent","parent":"q"}')
  routed('c', 1, '{"to":"a-person","parent":"p"}')
  routed('d', 1, '{')
  routed('e', 1, '{"to":"the-parent","parent":"p"}', 'question_asked')
  const read = () =>
    [...store.whoRoutedToWhom()].sort((left, right) => left.asker.localeCompare(right.asker))
  const query = `SELECT DISTINCT session_id AS asker, ${ROUTED_PARENT} AS parent FROM events
      WHERE type = 'request_routed' AND ${ROUTED_TO} IS NOT 'a-person'`
  const plan = () =>
    (db.prepare(`EXPLAIN QUERY PLAN ${query}`).all() as { detail: string }[])
      .map((row) => row.detail)
      .join(' ')
  const expected = [
    { asker: 'a', parent: 'p' },
    { asker: 'b', parent: 'q' },
  ]

  db.exec('DROP INDEX IF EXISTS events_request_routed_to_idx')
  expect(read()).toEqual(expected)
  expect(plan()).not.toContain('events_request_routed_to_idx')
  createRoutingParentIndex(db)
  expect(read()).toEqual(expected)
  expect(plan()).toContain('events_request_routed_to_idx')
})

it('a failed index creation does not stop the open, is said, and is tried again at the next open', async () => {
  const file = join(dir, 'workspace.sqlite')
  const opening = {
    file,
    folder: dir,
    existing: false,
    migrationsFolder: migrations,
    build: await buildLineage(migrations),
  }
  openWorkspaceDatabase(opening).close()
  const hasIndex = (database: AppDatabase) =>
    database.prepare("SELECT 1 FROM sqlite_master WHERE name = 'events_request_parent_idx'").get()

  // Something else holds the index's name, so creating it fails.
  const blocked = openDatabase(file)
  blocked.exec('DROP INDEX events_request_parent_idx; CREATE TABLE events_request_parent_idx (x)')
  blocked.close()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const slow = openWorkspaceDatabase({ ...opening, existing: true })
  try {
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('events_request_parent_idx'))
    expect(createSessionStore(slow).questionsRoutedToAtHand('nobody')).toEqual([])
    slow.exec('DROP TABLE events_request_parent_idx')
  } finally {
    slow.close()
    warn.mockRestore()
  }

  const again = openWorkspaceDatabase({ ...opening, existing: true })
  try {
    expect(hasIndex(again)).toBeTruthy()
  } finally {
    again.close()
  }
})
