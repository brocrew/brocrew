import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { LedgerActivity } from '../src/main/database/ledger'
import {
  asyncLedgerActivity,
  createSqliteLedgerActivity,
} from '../src/main/database/sqlite/ledger/activity'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe.each(['private', 'writer'] as const)('activity and digest windows (%s)', (mode) => {
  let db: AppDatabase
  let previous: SessionStore
  let activity: LedgerActivity

  beforeEach(() => {
    db = openDatabase(':memory:')
    applyMigrations(db, migrations)
    db.exec(`
      INSERT INTO agent_identity (id, slug, created_at) VALUES ('identity', 'fictional', 1);
      INSERT INTO provider_session
        (id, provider, cwd, agent_identity_id, created_at, updated_at) VALUES
        ('alpha', 'codex', '/fictional-activity', 'identity', 1, 1),
        ('beta', 'codex', '/fictional-activity', 'identity', 1, 1),
        ('unplaced', 'codex', '/fictional-activity', NULL, 1, 1);
    `)
    previous = createSessionStore(db)
    activity =
      mode === 'writer'
        ? asyncLedgerActivity(previous)
        : createSqliteLedgerActivity(db, previous.theActiveGeneration)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (db.open) db.close()
  })

  function route(sessionId: string, ordinal: number, at: number, generation = 0, payload?: string) {
    db.prepare(
      `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
       VALUES (?, ?, ?, ?, 'request_routed', ?, ?)`,
    ).run(
      `${sessionId}-${generation}-${ordinal}`,
      sessionId,
      generation,
      ordinal,
      payload ?? JSON.stringify({
        type: 'request_routed',
        requestId: `ask-${ordinal}`,
        to: 'the-parent',
        parent: 'beta',
      }),
      at,
    )
  }

  it('retains the covered-ledger count, exact time window and stable row ordering', async () => {
    route('beta', 0, 100)
    route('alpha', 1, 100)
    route('alpha', 0, 99)
    route('alpha', 2, 101)
    route('unplaced', 0, 100)
    const result = await activity.activityWindow(100, 101)
    expect(result).toEqual(previous.activityWindow(100, 101))
    expect(result.ledgers).toBe(2)
    expect(result.rows.map((row) => [row.sessionId, row.ordinal, row.at])).toEqual([
      ['alpha', 1, 100],
      ['beta', 0, 100],
    ])
    expect(await activity.digestWindow(100, 101)).toEqual(result)
  })

  it('counts malformed rows without describing the read as complete and empty', async () => {
    route('alpha', 0, 100, 0, '{')
    route('beta', 0, 100)
    const result = await activity.activityWindow(100, 101)
    expect(result.rowsUnread).toBe(1)
    expect(result.rows.map((row) => row.sessionId)).toEqual(['beta'])
    expect(await activity.digestWindow(100, 101)).toEqual(result)
  })

  it('incrementally reads new rows and replaces retained rows when the active generation changes', async () => {
    route('alpha', 0, 100)
    expect((await activity.digestWindow(100, 200)).rows).toHaveLength(1)
    route('alpha', 1, 101)
    expect((await activity.digestWindow(100, 200)).rows).toHaveLength(2)
    route('alpha', 0, 102, 1)
    db.prepare(
      `INSERT INTO derived_generation
        (session_id, active, normalizer_version, derived_through, highest, updated_at)
       VALUES ('alpha', 1, 1, 0, 1, 1)`,
    ).run()
    const result = await activity.digestWindow(100, 200)
    expect(result).toEqual(previous.digestWindow(100, 200))
    expect(result.rows.map((row) => [row.ordinal, row.at])).toEqual([[0, 102]])
  })

  it('does not keep rows read inside a rolled-back native transaction', async () => {
    let inside: ReturnType<LedgerActivity['digestWindow']> | undefined
    expect(() => {
      db.transaction(() => {
        route('alpha', 0, 100)
        inside = activity.digestWindow(100, 200)
        throw new Error('fictional rollback')
      })()
    }).toThrow('fictional rollback')
    expect((await inside)?.rows).toHaveLength(1)
    expect((await activity.digestWindow(100, 200)).rows).toEqual([])
  })

  it('rejects both reads after close instead of turning native failure into an empty window', async () => {
    db.close()
    await expect(activity.activityWindow(100, 200)).rejects.toThrow()
    await expect(activity.digestWindow(100, 200)).rejects.toThrow()
  })
})
