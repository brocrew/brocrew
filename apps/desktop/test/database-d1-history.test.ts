import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { LedgerHistory } from '../src/main/database/ledger'
import { createSqliteLedgerHistory } from '../src/main/database/sqlite/ledger/history'
import type { TranscriptEvent } from '../src/shared/conversation-events'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('bounded history reads through the async database interface', () => {
  let db: AppDatabase
  let previous: SessionStore
  let history: LedgerHistory

  beforeEach(() => {
    db = openDatabase(':memory:')
    applyMigrations(db, migrations)
    previous = createSessionStore(db)
    previous.create({
      id: 'history',
      provider: 'codex',
      cwd: '/fictional-history',
      approvalMode: 'ask',
      profileId: 'fictional',
    })
    history = createSqliteLedgerHistory(db, previous.theActiveGeneration)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (db.open) db.close()
  })

  function row(ordinal: number, event: TranscriptEvent | string, generation = 0): void {
    db.prepare(
      `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
       VALUES (?, 'history', ?, ?, ?, ?, ?)`,
    ).run(
      `row-${generation}-${ordinal}`,
      generation,
      ordinal,
      typeof event === 'string' ? 'user_turn' : event.type,
      typeof event === 'string' ? event : JSON.stringify(event),
      100 + ordinal,
    )
  }

  it('continues past whole damaged pages and retains the first readable page and row times', async () => {
    row(0, '{')
    row(1, '{')
    row(2, { type: 'user_turn', text: 'Readable after damage' })
    row(3, { type: 'user_turn', text: 'Later page' })
    expect(await history.eventsFrom('history', 0, 1)).toEqual(previous.eventsFrom('history', 0, 1))
    expect(await history.eventsFrom('history', 0, 1)).toMatchObject([
      { ordinal: 2, at: 102, event: { type: 'user_turn', text: 'Readable after damage' } },
    ])
    expect(await history.eventsFrom('history', 3, 1)).toMatchObject([{ ordinal: 3, at: 103 }])
    expect(await history.eventsFrom('history', 4, 1)).toEqual([])
    expect(await history.newestOfType('history', 'user_turn', 2)).toBeNull()
    expect(await history.newestOfType('history', 'user_turn', 4, 2)).toMatchObject({ ordinal: 3 })
    expect(await history.newestOfType('history', 'user_turn', 3, 3)).toBeNull()
  })

  it('retains event caps, turn boundaries, older-page facts and inventory in force', async () => {
    row(0, {
      type: 'tool_inventory',
      naming: { prefix: '', separator: '__' },
      declared: null,
      published: null,
      source: 'fictional',
    })
    row(1, { type: 'user_turn', text: 'First turn' })
    row(2, { type: 'assistant_message', text: 'First answer' })
    row(3, { type: 'user_turn', text: 'Second turn' })
    row(4, { type: 'assistant_message', text: 'Second answer' })
    row(5, { type: 'assistant_message', text: 'Second ending' })

    const latest = { turns: 1, maxEvents: 3 }
    expect(await history.turnWindow('history', latest)).toEqual(
      previous.turnWindow('history', latest),
    )
    expect(await history.turnWindow('history', latest)).toMatchObject({
      entries: [{ ordinal: 3 }, { ordinal: 4 }, { ordinal: 5 }],
      from: 3,
      hasOlder: true,
      turnAligned: true,
      toolsInForce: { ordinal: 0 },
    })
    expect(await history.turnWindow('history', { turns: 1, maxEvents: 2 })).toMatchObject({
      entries: [{ ordinal: 4 }, { ordinal: 5 }],
      from: 4,
      hasOlder: true,
      turnAligned: false,
    })
    expect(await history.turnWindow('history', { turns: 1, maxEvents: 3, before: 3 })).toMatchObject({
      entries: [{ ordinal: 1 }, { ordinal: 2 }],
      from: 1,
      hasOlder: true,
      turnAligned: true,
    })
    expect(await history.turnWindow('missing', { turns: 1, maxEvents: 3 })).toEqual({
      entries: [],
      from: 0,
      hasOlder: false,
      turnAligned: true,
    })
  })

  it('uses the private owner generation for every operation and does not expose staged rows', async () => {
    row(0, { type: 'user_turn', text: 'Active zero' })
    row(0, { type: 'user_turn', text: 'Staged one' }, 1)
    db.prepare(
      `INSERT INTO derived_generation
        (session_id, active, normalizer_version, derived_through, building, highest, updated_at)
       VALUES ('history', 0, 1, 0, 1, 1, 1)`,
    ).run()
    expect(await history.eventsFrom('history', 0, 1)).toMatchObject([
      { event: { text: 'Active zero' } },
    ])
    db.prepare(`UPDATE derived_generation SET active = 1, building = NULL`).run()
    expect(await history.eventsFrom('history', 0, 1)).toMatchObject([
      { event: { text: 'Staged one' } },
    ])
    expect(await history.newestOfType('history', 'user_turn')).toEqual(
      previous.newestOfType?.('history', 'user_turn'),
    )
    expect(await history.turnWindow('history', { turns: 1, maxEvents: 3 })).toMatchObject({
      entries: [{ event: { text: 'Staged one' } }],
    })
  })

  it('restores indexed out-of-page ancestry and retains missing and exhausted-budget answers', async () => {
    row(0, { type: 'user_turn', text: 'Earlier' })
    row(1, { type: 'tool_call', id: 'earlier-read', name: 'Read', summary: 'Earlier file' })
    row(2, { type: 'user_turn', text: 'Visible turn' })
    row(3, { type: 'tool_result', id: 'earlier-read', summary: 'Kept file', ok: true })
    const page = await history.eventsFrom('history', 3, 1)
    expect(await history.ancestryContext('history', page, 3, 10)).toEqual(
      previous.ancestryContext('history', page, 3, 10),
    )
    expect(await history.ancestryContext('history', page, 3, 10)).toMatchObject({
      entries: [{ ordinal: 1 }],
      missing: [],
      truncated: false,
    })
    expect(await history.ancestryContext('history', page, 3, 0)).toMatchObject({
      entries: [],
      missing: [],
      truncated: true,
    })
    const missing = [{
      ordinal: 4,
      at: 104,
      event: {
        type: 'tool_result' as const,
        id: 'absent',
        summary: 'Missing origin',
        ok: true,
      },
    }]
    expect(await history.ancestryContext('history', missing, 4, 10)).toMatchObject({
      entries: [],
      missing: [{ kind: 'tool', id: 'absent' }],
      truncated: false,
    })
  })

  it('does not recover ancestry across a reset boundary', async () => {
    row(0, { type: 'tool_call', id: 'before-reset', name: 'Read', summary: 'Old file' })
    row(1, {
      type: 'conversation_reset',
      ref: {
        provider: 'claude',
        sessionId: 'fictional-reset',
        cwd: '/fictional-history',
        rotation: 0,
      },
      source: 'fictional',
    })
    row(2, { type: 'tool_result', id: 'before-reset', summary: 'Old result', ok: true })
    const page = await history.eventsFrom('history', 2, 1)
    expect(await history.ancestryContext('history', page, 2, 10)).toEqual(
      previous.ancestryContext('history', page, 2, 10),
    )
    expect(await history.ancestryContext('history', page, 2, 10)).toMatchObject({
      entries: [],
      missing: [{ kind: 'tool', id: 'before-reset' }],
      truncated: false,
    })
  })

  it('retains optional planner hints when their indexes are absent at construction', async () => {
    db.exec('DROP INDEX IF EXISTS events_fold_idx; DROP INDEX IF EXISTS events_inventory_idx')
    history = createSqliteLedgerHistory(db, previous.theActiveGeneration)
    row(0, {
      type: 'tool_inventory',
      naming: { prefix: '', separator: '__' },
      declared: null,
      published: null,
      source: 'fictional',
    })
    row(1, { type: 'user_turn', text: 'Readable without optional hints' })
    expect(await history.newestOfType('history', 'tool_inventory')).toMatchObject({ ordinal: 0 })
    expect(await history.newestOfType('history', 'launched')).toBeNull()
    expect(await history.turnWindow('history', { turns: 1, maxEvents: 1 })).toEqual(
      previous.turnWindow('history', { turns: 1, maxEvents: 1 }),
    )
    expect(await history.turnWindow('history', { turns: 1, maxEvents: 1 })).toMatchObject({
      entries: [{ ordinal: 1 }],
      toolsInForce: { ordinal: 0 },
    })
  })

  it('rejects native read errors for every operation after close', async () => {
    db.close()
    await expect(history.eventsFrom('history', 0, 1)).rejects.toThrow()
    await expect(history.newestOfType('history', 'user_turn')).rejects.toThrow()
    await expect(history.turnWindow('history', { turns: 1, maxEvents: 1 })).rejects.toThrow()
    await expect(history.ancestryContext('history', [], 0, 1)).rejects.toThrow()
  })
})
