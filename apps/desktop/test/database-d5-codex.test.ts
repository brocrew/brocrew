import Database from 'better-sqlite3'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import {
  codexRolloutPath,
  codexRolloutsOf,
  readCodexDiscovery,
} from '../src/main/database/evidence'

const roots: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function folder(): string {
  const root = mkdtempSync(join(tmpdir(), 'brobot2-db-codex-'))
  roots.push(root)
  return root
}

function seed(state: string): Database.Database {
  const db = new Database(state)
  db.exec(`CREATE TABLE threads (
    id TEXT, cwd TEXT, rollout_path, archived INTEGER,
    created_at INTEGER, created_at_ms INTEGER, updated_at INTEGER, updated_at_ms INTEGER
  )`)
  db.prepare('INSERT INTO threads VALUES (?, ?, ?, 0, 1, 1000, 2, 2000)').run(
    'native-thread', '/native/work', '/native/rollout.jsonl',
  )
  return db
}

it('retains native rows and order when description columns and spawn edges are absent', async () => {
  const state = join(folder(), 'state_5.sqlite')
  const db = seed(state)
  db.prepare('INSERT INTO threads VALUES (?, ?, ?, 1, 3, NULL, 4, NULL)').run(
    'older-schema-child', '/other/work', '/other/rollout.jsonl',
  )
  db.close()
  expect(await readCodexDiscovery(state)).toEqual({
    rows: [
      {
        id: 'older-schema-child', cwd: '/other/work', rollout_path: '/other/rollout.jsonl',
        archived: 1, created_at: 3, created_at_ms: null, updated_at: 4, updated_at_ms: null,
      },
      {
        id: 'native-thread', cwd: '/native/work', rollout_path: '/native/rollout.jsonl',
        archived: 0, created_at: 1, created_at_ms: 1000, updated_at: 2, updated_at_ms: 2000,
      },
    ],
    edges: [],
  })
})

it('retains optional native descriptions and descent evidence without decoding identities', async () => {
  const state = join(folder(), 'state_8.sqlite')
  const db = seed(state)
  const source = '{"subagent":{"thread_spawn":{"parent_thread_id":"parent"}}}'
  db.exec(`ALTER TABLE threads ADD COLUMN title TEXT;
    ALTER TABLE threads ADD COLUMN source TEXT;
    ALTER TABLE threads ADD COLUMN agent_nickname TEXT;
    CREATE TABLE thread_spawn_edges (child_thread_id TEXT, parent_thread_id TEXT)`)
  db.prepare('UPDATE threads SET title = ?, source = ?, agent_nickname = ?').run(
    'Native title', source, 'Supplied nickname',
  )
  db.prepare('INSERT INTO thread_spawn_edges VALUES (?, ?)').run('native-thread', 'parent')
  db.close()
  const records = await readCodexDiscovery(state)
  expect(records?.rows[0]?.title).toBe('Native title')
  expect(records?.rows[0]?.source).toBe(source)
  expect(records?.rows[0]?.agent_nickname).toBe('Supplied nickname')
  expect(records?.rows[0]).not.toHaveProperty('first_user_message')
  expect(records?.edges).toEqual([{ child_thread_id: 'native-thread', parent_thread_id: 'parent' }])
})

it('materializes one batch from one owned copy, keeping only string rollout paths', async () => {
  const root = folder()
  const state = join(root, 'state_5.sqlite')
  const db = seed(state)
  db.prepare('INSERT INTO threads (id, rollout_path) VALUES (?, ?)').run('number', 42)
  db.close()
  const copied: string[] = []
  const prepare = Database.prototype.prepare
  vi.spyOn(Database.prototype, 'prepare').mockImplementation(function (this: Database.Database, sql) {
    copied.push(this.name)
    expect(existsSync(this.name)).toBe(true)
    return prepare.call(this, sql)
  })
  const closed = vi.spyOn(Database.prototype, 'close')
  expect(await codexRolloutsOf(state, ['native-thread', 'missing', 'number', 'native-thread']))
    .toEqual(new Map([['native-thread', '/native/rollout.jsonl']]))
  expect(copied).toHaveLength(1)
  expect(copied[0]).not.toBe(state)
  expect(existsSync(dirname(copied[0]!))).toBe(false)
  expect(closed).toHaveBeenCalledTimes(1)
})

it('returns null for absent and non-string records and does not open a copy for an empty batch', async () => {
  const state = join(folder(), 'state_5.sqlite')
  const db = seed(state)
  db.prepare('INSERT INTO threads (id, rollout_path) VALUES (?, ?)').run('number', 42)
  db.close()
  expect(await codexRolloutPath(state, 'native-thread')).toBe('/native/rollout.jsonl')
  expect(await codexRolloutPath(state, 'missing')).toBeNull()
  expect(await codexRolloutPath(state, 'number')).toBeNull()
  const prepare = vi.spyOn(Database.prototype, 'prepare')
  expect(await codexRolloutsOf(join(dirname(state), 'missing.sqlite'), [])).toEqual(new Map())
  expect(prepare).not.toHaveBeenCalled()
})

it('closes and removes an unreadable query copy before returning null', async () => {
  const state = join(folder(), 'state_5.sqlite')
  const db = new Database(state)
  db.exec('CREATE TABLE unrelated (id TEXT)')
  db.close()
  const copies: string[] = []
  const prepare = Database.prototype.prepare
  vi.spyOn(Database.prototype, 'prepare').mockImplementation(function (this: Database.Database, sql) {
    copies.push(this.name)
    return prepare.call(this, sql)
  })
  const closed = vi.spyOn(Database.prototype, 'close')
  expect(await codexRolloutPath(state, 'native-thread')).toBeNull()
  expect(copies).toHaveLength(1)
  expect(existsSync(dirname(copies[0]!))).toBe(false)
  expect(closed).toHaveBeenCalledTimes(1)
  expect(await readCodexDiscovery(join(dirname(state), 'missing.sqlite'))).toBeNull()
})

it('reads committed WAL rows through a copy without changing provider-owned files', async () => {
  const root = folder()
  const state = join(root, 'state_5.sqlite')
  const db = seed(state)
  try {
    db.pragma('journal_mode = WAL')
    db.prepare('INSERT INTO threads (id, rollout_path) VALUES (?, ?)').run('wal-only', '/wal/rollout.jsonl')
    const names = readdirSync(root).sort()
    const before = [readFileSync(state), readFileSync(`${state}-wal`)]
    expect(await codexRolloutPath(state, 'wal-only')).toBe('/wal/rollout.jsonl')
    expect([readFileSync(state), readFileSync(`${state}-wal`)]).toEqual(before)
    expect(readdirSync(root).sort()).toEqual(names)
  } finally {
    db.close()
  }
})
