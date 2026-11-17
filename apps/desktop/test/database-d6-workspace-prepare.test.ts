import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../src/main/database/sqlite/lifecycle/connection'
import {
  MigrationFailed,
  prepareSqliteWorkspace,
  type WorkspaceMigrationTrace,
} from '../src/main/database/sqlite/lifecycle/workspace-startup'
import { importWorkspaceBooks } from '../src/main/database/sqlite/workspace/legacy-import'

vi.mock('../src/main/database/sqlite/workspace/legacy-import', () => ({
  importWorkspaceBooks: vi.fn(),
}))

const roots: string[] = []
const connections: AppDatabase[] = []
const migrationsFolder = join(
  dirname(fileURLToPath(import.meta.url)),
  '../src/main/db/migrations',
)

beforeEach(() => {
  vi.mocked(importWorkspaceBooks).mockReset()
})
afterEach(() => {
  for (const db of connections.splice(0)) if (db.open) db.close()
  for (const folder of roots.splice(0)) rmSync(folder, { recursive: true, force: true })
})

function location() {
  const folder = mkdtempSync(join(tmpdir(), 'fictional-d6-prepare-'))
  roots.push(folder)
  return {
    file: join(folder, 'brobot2.sqlite'),
    folder,
    migrationsFolder,
    build: [],
    existing: undefined,
  }
}

function trace(events: string[]): WorkspaceMigrationTrace {
  return {
    beginMigration() {
      events.push('begin')
      return (error) => {
        events.push(error ? 'failed' : 'finished')
      }
    },
    timeMigration(run) {
      events.push('timed')
      run()
    },
  }
}

it('imports books on the migrated writer before returning it to startup composition', () => {
  const options = location()
  const events: string[] = []
  let imported: AppDatabase | undefined
  vi.mocked(importWorkspaceBooks).mockImplementation((database, folder) => {
    imported = database
    connections.push(database)
    expect(folder).toBe(options.folder)
    expect(database.inTransaction).toBe(false)
    expect(
      database.prepare("SELECT name FROM sqlite_master WHERE name='provider_session'").get(),
    ).toEqual({ name: 'provider_session' })
    database.exec("CREATE TABLE imported_book(value TEXT); INSERT INTO imported_book VALUES('kept')")
    events.push('books')
  })
  const database = prepareSqliteWorkspace(options, trace(events))
  expect(database).toBe(imported)
  expect(importWorkspaceBooks).toHaveBeenCalledOnce()
  expect(importWorkspaceBooks).toHaveBeenCalledWith(database, options.folder)
  expect(database.prepare('SELECT value FROM imported_book').all()).toEqual([{ value: 'kept' }])
  expect(events).toEqual(['begin', 'timed', 'finished', 'books'])
  expect(database.open).toBe(true)
})

it('does not import books when migration fails', () => {
  const options = location()
  const events: string[] = []
  expect(() =>
    prepareSqliteWorkspace(
      { ...options, migrationsFolder: join(options.folder, 'absent') },
      trace(events),
    ),
  ).toThrow(MigrationFailed)
  expect(importWorkspaceBooks).not.toHaveBeenCalled()
  expect(events).toEqual(['begin', 'timed', 'failed'])
})
