import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import type { WorkspaceFactsReader } from '../src/main/database'
import { createSqliteWorkspaceFacts } from '../src/main/database/sqlite/workspace-facts'

describe('workspace diagnostic facts through the async database interface', () => {
  let database: AppDatabase
  let facts: WorkspaceFactsReader

  beforeEach(() => {
    database = openDatabase(':memory:')
    database.exec(`
      CREATE TABLE __drizzle_migrations (id INTEGER PRIMARY KEY);
      CREATE TABLE provider_session (id TEXT PRIMARY KEY);
    `)
    facts = createSqliteWorkspaceFacts(database)
  })

  afterEach(() => {
    if (database.open) database.close()
  })

  it('reads empty counts, then committed changes on the same connection without caching', async () => {
    expect(await facts.migrationCount()).toBe(0)
    expect(await facts.counts()).toEqual({ migrationsApplied: 0, providerSessionCount: 0 })

    database.exec(`
      INSERT INTO __drizzle_migrations VALUES (1), (2);
      INSERT INTO provider_session VALUES ('first'), ('second');
    `)
    expect(await facts.migrationCount()).toBe(2)
    expect(await facts.counts()).toEqual({ migrationsApplied: 2, providerSessionCount: 2 })

    database.prepare('DELETE FROM provider_session WHERE id = ?').run('first')
    expect(await facts.counts()).toEqual({ migrationsApplied: 2, providerSessionCount: 1 })
    expect(database.open).toBe(true)
  })

  it('keeps an unreadable migration count distinct from zero while reading sessions', async () => {
    database.exec(`
      DROP TABLE __drizzle_migrations;
      INSERT INTO provider_session VALUES ('kept');
    `)
    expect(await facts.migrationCount()).toBeNull()
    expect(await facts.counts()).toEqual({ migrationsApplied: null, providerSessionCount: 1 })
  })

  it('rejects a missing session table instead of returning an empty workspace', async () => {
    database.exec('DROP TABLE provider_session')
    expect(await facts.migrationCount()).toBe(0)
    await expect(facts.counts()).rejects.toThrow(/provider_session/)
  })

  it('retains the nullable migration failure but rejects full counts after close', async () => {
    database.close()
    expect(await facts.migrationCount()).toBeNull()
    await expect(facts.counts()).rejects.toThrow()
  })
})
