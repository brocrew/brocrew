import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { conversationFolders } from '../src/main/database/index'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const at = (...parts: string[]): string => resolve('/data', ...parts)
let db: AppDatabase
beforeEach(() => {
  db = openDatabase(':memory:')
  applyMigrations(db, migrations)
  const talk = db.prepare(
    `INSERT INTO provider_session (id, provider, cwd, status, profile_id, created_at, updated_at)
     VALUES (?, 'claude', ?, ?, 'ada', 1, ?)`,
  )
  talk.run('rests', at('rests'), 'ended', 3)
  talk.run('runs', at('runs'), 'idle', 2)
  talk.run('starts', at('starts'), 'ended', 1)
  const work = db.prepare(
    `INSERT INTO work (id, parent_id, number, owner_session_id, given_by_session_id, title, brief, folder, created_at)
     VALUES (?, ?, 1, ?, ?, 'a job', 'do it', ?, 1)`,
  )
  db.prepare(
    `INSERT INTO work (id, number, owner_session_id, created_at) VALUES ('root', 1, 'rests', 1)`,
  ).run()
  work.run('given-1', 'root', 'starts', 'rests', at('given'))
  work.run('given-2', 'given-1', 'runs', 'rests', 'beside')
  work.run('given-3', 'given-2', 'rests', 'runs', at('of one that rests'))
})
afterEach(() => db.close())

it('names each conversation’s folder, and the ones those that run were given', () => {
  const folders = conversationFolders(db, new Set(['starts']))
  expect(folders.map(({ id, cwd, running }) => [id, cwd, running])).toEqual([
    ['rests', at('rests'), false],
    ['runs', at('runs'), true],
    // A relative one is read from the folder of the conversation that gave it.
    ['runs', at('rests', 'beside'), true],
    ['starts', at('starts'), true],
    ['starts', at('given'), true],
  ])
  expect(conversationFolders(db, new Set()).find(({ id }) => id === 'starts')?.running).toBe(false)
})
