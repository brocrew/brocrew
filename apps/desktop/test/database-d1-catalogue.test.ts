import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { SessionCatalogue } from '../src/main/database/ledger'
import {
  createSqliteCatalogue,
  createSqliteCatalogueRead,
} from '../src/main/database/sqlite/ledger/catalogue'
import { NORMALIZER_VERSION } from '../src/main/archive/normalizer'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('catalogue reads through the async database interface', () => {
  let db: AppDatabase
  let catalogue: SessionCatalogue
  let previous: SessionStore

  beforeEach(() => {
    db = openDatabase(':memory:')
    applyMigrations(db, migrations)
    previous = createSessionStore(db)
    catalogue = createSqliteCatalogue(db)
  })

  afterEach(() => {
    if (db.open) db.close()
  })

  function record(id: string, updatedAt: number, externalRef: string | null = ref(id)) {
    db.prepare(
      `INSERT INTO provider_session
        (id, provider, external_ref, cwd, status, approval_mode, profile_id, created_at, updated_at)
       VALUES (?, 'claude', ?, '/fictional-catalogue', 'idle', 'ask', 'fictional', 1, ?)`,
    ).run(id, externalRef, updatedAt)
  }

  function ref(id: string): string {
    return JSON.stringify({
      provider: 'claude',
      sessionId: `provider-${id}`,
      cwd: '/fictional-catalogue',
      rotation: 0,
    })
  }

  function event(sessionId: string, generation: number, ordinal: number): void {
    db.prepare(
      `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
       VALUES (?, ?, ?, ?, 'user_turn', '{"type":"user_turn","text":"kept"}', ?)`,
    ).run(`${sessionId}-${generation}-${ordinal}`, sessionId, generation, ordinal, 10 + ordinal)
  }

  function ended(sessionId: string, generation: number, ordinal: number, ending: string): void {
    db.prepare(
      `INSERT INTO turn
        (id, session_id, generation, ordinal, prompt, opened_at, closed_at, end_reason)
       VALUES (?, ?, ?, ?, 'fictional', 1, 2, ?)`,
    ).run(`turn-${generation}-${ordinal}`, sessionId, generation, ordinal, ending)
  }

  it('keeps absent rows and an empty catalogue distinct from read failure', async () => {
    expect(await catalogue.find('absent')).toBeNull()
    expect(await catalogue.findLive('absent')).toBeNull()
    expect(await catalogue.recordedOne('absent')).toBeNull()
    expect(await catalogue.resumable()).toEqual([])
    expect(await catalogue.unresumable()).toEqual([])
    expect(await catalogue.recorded()).toEqual([])
    expect(db.open).toBe(true)
  })

  it('matches existing results and ordering for reopenable, damaged, adopted and restored rows', async () => {
    record('parent', 20)
    record('unnamed', 10, null)
    record('damaged', 50, '{')
    record('own-home', 40)
    record('restored', 60)
    record('child', 30)
    db.prepare(`UPDATE provider_session SET adopted_at = 5, profile_id = NULL WHERE id = ?`).run(
      'own-home',
    )
    db.prepare(`UPDATE provider_session SET restored_at = 6 WHERE id = ?`).run('restored')
    db.prepare(`UPDATE provider_session SET child_descent = ? WHERE id = ?`).run(
      '{"parentSessionId":"provider-parent"}',
      'child',
    )

    expect(await catalogue.recorded()).toEqual(previous.recorded())
    expect(await catalogue.resumable()).toEqual(previous.resumable())
    expect(await catalogue.unresumable()).toEqual(previous.unresumable())
    expect(await catalogue.find('child')).toEqual(previous.find('child'))
    expect(await catalogue.findLive('damaged')).toEqual(previous.findLive('damaged'))
    expect(await catalogue.recordedOne('unnamed')).toEqual(previous.recordedOne('unnamed'))
    expect((await catalogue.recorded()).map((row) => row.sessionId)).toEqual([
      'restored',
      'damaged',
      'own-home',
      'child',
      'parent',
      'unnamed',
    ])
    expect((await catalogue.resumable()).map((row) => row.sessionId)).toEqual(['child', 'parent'])
    expect(await catalogue.find('child')).toMatchObject({
      resumeRefusal: expect.stringContaining('sub-agent conversation'),
    })
    expect(await catalogue.recordedOne('restored')).toMatchObject({
      restoredFromBundle: true,
      unresumableReason: expect.stringContaining('restored from a bundle'),
    })
    expect(await catalogue.recordedOne('own-home')).toMatchObject({
      foundInUserHome: true,
      unresumableReason: expect.stringContaining('own folder'),
    })
    expect(await catalogue.find('damaged')).toBeNull()
  })

  it('reads transcript presence and the last closed turn only from the active generation', async () => {
    record('projected', 20)
    event('projected', 0, 0)
    event('projected', 2, 0)
    ended('projected', 0, 9, 'failed')
    ended('projected', 1, 1, 'completed')
    ended('projected', 1, 2, 'interrupted')
    ended('projected', 2, 99, 'failed')
    db.prepare(
      `INSERT INTO derived_generation
        (session_id, active, normalizer_version, derived_through, building, highest, updated_at)
       VALUES ('projected', 1, ?, 0, 2, 2, 1)`,
    ).run(NORMALIZER_VERSION)

    expect(await catalogue.recordedOne('projected')).toMatchObject({
      hasTranscript: false,
      lastEnding: 'interrupted',
      derived: 'rebuilding',
    })
    event('projected', 1, 0)
    db.prepare(`UPDATE derived_generation SET building = NULL WHERE session_id = 'projected'`).run()
    expect(await catalogue.recordedOne('projected')).toEqual(previous.recordedOne('projected'))
    expect(await catalogue.recordedOne('projected')).toMatchObject({
      hasTranscript: true,
      lastEnding: 'interrupted',
      derived: 'current',
    })
    db.prepare(`UPDATE derived_generation SET active = 2 WHERE session_id = 'projected'`).run()
    expect(await catalogue.find('projected')).toMatchObject({
      hasTranscript: true,
      lastEnding: 'failed',
    })
  })

  it('rereads person choices and nullable live fields without retaining a stale row', async () => {
    record('changing', 1)
    expect(await catalogue.findLive('changing')).toMatchObject({
      model: null,
      reasoningEffort: null,
    })
    db.prepare(
      `UPDATE provider_session SET model = 'chosen', reasoning_effort = 'high', approval_mode = 'auto',
         model_or_effort_set_by_a_person_at = 7, reported_model = 'reported', reported_effort = 'medium',
         plan_mode = 1, plan_ended_at = 8, profile_id = NULL WHERE id = 'changing'`,
    ).run()
    expect(await catalogue.find('changing')).toEqual(previous.find('changing'))
    expect(await catalogue.find('changing')).toMatchObject({
      model: 'chosen',
      reasoningEffort: 'high',
      approvalMode: 'auto',
      profileId: null,
      modelOrEffortSetByAPersonAt: 7,
      reportedModel: 'reported',
      reportedEffort: 'medium',
      planMode: true,
      planEndedAt: 8,
    })
    expect(await catalogue.findLive('changing')).toMatchObject({
      model: 'chosen',
      reasoningEffort: 'high',
      approvalMode: 'auto',
      profileId: null,
    })
  })

  it('keeps private worker existence independent of catalogue interpretation', () => {
    const read = createSqliteCatalogueRead(db)
    record('damaged', 1, '{')
    expect(read.find('damaged')).toBeNull()
    expect(read.hasSession('damaged')).toBe(true)
    expect(read.hasSession('absent')).toBe(false)
  })

  it('rejects every read after connection close instead of answering an empty catalogue', async () => {
    db.close()
    await expect(catalogue.find('missing')).rejects.toThrow()
    await expect(catalogue.findLive('missing')).rejects.toThrow()
    await expect(catalogue.recordedOne('missing')).rejects.toThrow()
    await expect(catalogue.resumable()).rejects.toThrow()
    await expect(catalogue.unresumable()).rejects.toThrow()
    await expect(catalogue.recorded()).rejects.toThrow()
  })
})
