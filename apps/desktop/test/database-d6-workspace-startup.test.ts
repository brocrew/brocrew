import Database from 'better-sqlite3'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { ExistingWorkspace, WorkspaceUnavailable } from '../src/main/workspace-startup'
import { openDatabase, type AppDatabase } from '../src/main/database/sqlite/lifecycle/connection'
import {
  NewerDatabaseError,
  UnreadableDatabaseError,
} from '../src/main/db/newer-database'
import {
  MigrationFailed,
  migrateAdmittedWorkspace,
  openAdmittedWorkspace,
  type WorkspaceMigrationTrace,
} from '../src/main/database/sqlite/lifecycle/workspace-startup'

const roots: string[] = []
const connections: AppDatabase[] = []
const hash = 'a'.repeat(64)
const build = [{ hash, createdAt: 1, recordedAs: [hash] }]
const migrations = join(
  dirname(fileURLToPath(import.meta.url)),
  '../src/main/db/migrations',
)

afterEach(() => {
  for (const db of connections.splice(0)) if (db.open) db.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function location() {
  const folder = mkdtempSync(join(tmpdir(), 'fictional-d6-startup-'))
  roots.push(folder)
  return { folder, file: join(folder, 'brobot2.sqlite'), build, existing: undefined }
}

function recorded(at: number, recordedHash = hash) {
  const options = location()
  const db = openDatabase(options.file)
  db.exec(`CREATE TABLE __drizzle_migrations(hash TEXT, created_at NUMERIC);
    CREATE TABLE kept(value TEXT);
    INSERT INTO kept VALUES('fictional original');`)
  db.prepare('INSERT INTO __drizzle_migrations VALUES(?,?)').run(recordedHash, at)
  db.close()
  return options
}

function originalRows(file: string) {
  const read = new Database(file, { readonly: true, fileMustExist: true })
  try {
    return read.prepare('SELECT value FROM kept').all()
  } finally {
    read.close()
  }
}

function trace(events: string[]): WorkspaceMigrationTrace {
  return {
    beginMigration() {
      events.push('begin')
      return (error) => events.push(error ? 'failed' : 'finished')
    },
    timeMigration(run) {
      events.push('timed')
      run()
    },
  }
}

it('admits a matching lineage on its original writer without rewriting the stored rows', () => {
  const options = recorded(1)
  const db = openAdmittedWorkspace(options)
  connections.push(db)
  expect(db.open).toBe(true)
  expect(db.prepare('SELECT value FROM kept').all()).toEqual([{ value: 'fictional original' }])
  expect(db.prepare('SELECT hash, created_at FROM __drizzle_migrations').all()).toEqual([
    { hash, created_at: 1 },
  ])
})

it('refuses newer data before migration and leaves the original logical rows unchanged', () => {
  const options = recorded(2)
  expect(() => openAdmittedWorkspace(options)).toThrow(NewerDatabaseError)
  expect(originalRows(options.file)).toEqual([{ value: 'fictional original' }])
})

it('keeps foreign lineage distinct from newer lineage without changing the stored rows', () => {
  const options = recorded(1, 'b'.repeat(64))
  expect(() => openAdmittedWorkspace(options)).toThrow(UnreadableDatabaseError)
  expect(originalRows(options.file)).toEqual([{ value: 'fictional original' }])
})

it('does not recreate a configured workspace database that is missing', () => {
  const options = location()
  expect(() =>
    openAdmittedWorkspace({ ...options, existing: new ExistingWorkspace(options.folder) }),
  ).toThrow(WorkspaceUnavailable)
  expect(existsSync(options.file)).toBe(false)
})

it('retains the startup migration trace order and leaves the successful writer open', () => {
  const db = openDatabase(':memory:')
  connections.push(db)
  const events: string[] = []
  migrateAdmittedWorkspace(db, migrations, trace(events))
  expect(events).toEqual(['begin', 'timed', 'finished'])
  expect(db.open).toBe(true)
  expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
})

it('records the failed startup migration and closes the writer before returning its failure', () => {
  const db = openDatabase(':memory:')
  connections.push(db)
  const events: string[] = []
  expect(() => migrateAdmittedWorkspace(db, join(location().folder, 'absent'), trace(events))).toThrow(
    MigrationFailed,
  )
  expect(events).toEqual(['begin', 'timed', 'failed'])
  expect(db.open).toBe(false)
})
