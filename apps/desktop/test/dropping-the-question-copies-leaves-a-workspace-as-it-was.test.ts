import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const DROPPING = '0038_drop_question_copies'

/** What builds before the migration made at open: the derived copies, as they were written. */
const OLD_COPIES = [
  `CREATE TABLE question_copy (
     event_id TEXT PRIMARY KEY NOT NULL, passed_up_from NOT NULL, session_id TEXT NOT NULL)`,
  `CREATE TABLE question_copy_progress (
     id INTEGER PRIMARY KEY CHECK (id = 1), after_session TEXT, after_generation INTEGER,
     after_ordinal INTEGER, done INTEGER NOT NULL DEFAULT 0)`,
  `INSERT INTO question_copy_progress (id, done) VALUES (1, 1)`,
  `CREATE INDEX question_copy_key_idx ON question_copy (passed_up_from, session_id)`,
  `CREATE TRIGGER question_copy_insert AFTER INSERT ON events
     WHEN new.type = 'question_asked'
     BEGIN INSERT OR REPLACE INTO question_copy (event_id, passed_up_from, session_id)
       VALUES (new.id, json_extract(new.payload, '$.passedUpFrom'), new.session_id); END`,
  `CREATE TRIGGER question_copy_delete AFTER DELETE ON events
     WHEN old.type = 'question_asked' BEGIN DELETE FROM question_copy WHERE event_id = old.id; END`,
  `CREATE TRIGGER question_copy_update AFTER UPDATE OF id, session_id, type, payload ON events
     WHEN old.type = 'question_asked' OR new.type = 'question_asked'
     BEGIN DELETE FROM question_copy WHERE event_id = old.id; END`,
]
const COPY_OBJECTS = [
  ['table', 'question_copy'],
  ['table', 'question_copy_progress'],
  ['index', 'question_copy_key_idx'],
  ['trigger', 'question_copy_insert'],
  ['trigger', 'question_copy_delete'],
  ['trigger', 'question_copy_update'],
] as const

describe('dropping the question copies leaves a workspace as it was', () => {
  let folder: string
  let db: AppDatabase
  const present = (type: string, name: string): boolean =>
    db.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?').get(type, name) !==
    undefined
  const events = () =>
    db.prepare('SELECT id, session_id, type, payload FROM events ORDER BY id').all()

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'fictional-drop-copies-'))
    db = openDatabase(join(folder, 'fictional.sqlite'))
  })
  afterEach(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('a workspace that has the copies loses them, keeps every other row, and opens as before', () => {
    // The migrations as the build before this one knew them, without the dropping one.
    const before = join(folder, 'migrations-before')
    cpSync(migrations, before, { recursive: true })
    rmSync(join(before, `${DROPPING}.sql`))
    const journal = JSON.parse(readFileSync(join(before, 'meta/_journal.json'), 'utf8')) as {
      entries: { tag: string }[]
    }
    // Nor any later one: a migration applied after the dropping one would end its turn.
    journal.entries = journal.entries.slice(
      0,
      journal.entries.findIndex((one) => one.tag === DROPPING),
    )
    writeFileSync(join(before, 'meta/_journal.json'), JSON.stringify(journal))
    applyMigrations(db, before)
    const store = createSessionStore(db)
    store.create({
      id: 'alpha',
      provider: 'codex',
      cwd: folder,
      approvalMode: 'ask',
      profileId: 'fictional',
    })
    for (const statement of OLD_COPIES) db.exec(statement)
    db.prepare(
      'INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at) VALUES (?, ?, 0, ?, ?, ?, ?)',
    ).run(
      'evt_question',
      'alpha',
      1,
      'question_asked',
      JSON.stringify({ type: 'question_asked', requestId: 'q1', passedUpFrom: 'first' }),
      1000,
    )
    for (const [type, name] of COPY_OBJECTS) expect(present(type, name), name).toBe(true)
    expect(db.prepare('SELECT count(*) AS n FROM question_copy').get()).toEqual({ n: 1 })
    const kept = events()
    const sessions = db.prepare('SELECT id, provider, cwd FROM provider_session').all()

    applyMigrations(db, migrations)

    for (const [type, name] of COPY_OBJECTS) expect(present(type, name), name).toBe(false)
    expect(events()).toEqual(kept)
    expect(db.prepare('SELECT id, provider, cwd FROM provider_session').all()).toEqual(sessions)
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    createSessionStore(db)
    // A write that the dropped triggers used to follow now has nothing to follow.
    expect(() =>
      db
        .prepare(
          'INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at) VALUES (?, ?, 0, ?, ?, ?, ?)',
        )
        .run('evt_next', 'alpha', 2, 'question_asked', '{"passedUpFrom":"first"}', 1001),
    ).not.toThrow()
    expect(warned).not.toHaveBeenCalled()
  })

  it('a fresh workspace never has them, and the migration changes nothing in it', () => {
    applyMigrations(db, migrations)
    for (const [type, name] of COPY_OBJECTS) expect(present(type, name), name).toBe(false)
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const store = createSessionStore(db)
    store.create({
      id: 'alpha',
      provider: 'codex',
      cwd: folder,
      approvalMode: 'ask',
      profileId: 'fictional',
    })
    expect(db.prepare('SELECT id FROM provider_session').all()).toEqual([{ id: 'alpha' }])
    expect(warned).not.toHaveBeenCalled()
    const applied = db.prepare('SELECT count(*) AS n FROM __drizzle_migrations').get() as {
      n: number
    }
    const files = (
      JSON.parse(readFileSync(join(migrations, 'meta/_journal.json'), 'utf8')) as {
        entries: unknown[]
      }
    ).entries.length
    expect(applied.n).toBe(files)
  })
})
