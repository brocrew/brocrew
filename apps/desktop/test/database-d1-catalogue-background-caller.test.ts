import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { RecordedSession, ResumableSession, SessionCatalogue } from '../src/main/database'
import { composeSqliteHostDatabase } from '../src/main/database/sqlite/host-composition'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { ancestryHostDeps } from './lib/work-ancestry-fixture'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('background passes await the catalogue within their existing admission', () => {
  let directory: string
  let db: AppDatabase
  let store: SessionStore
  let catalogue: SessionCatalogue
  let host: RuntimeHost
  let database: Awaited<ReturnType<typeof composeSqliteHostDatabase>>
  let lookup: ReturnType<typeof vi.fn<() => null>>

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), 'fictional-catalogue-background-'))
    db = openDatabase(':memory:')
    applyMigrations(db, migrations)
    store = createSessionStore(db)
    store.create({
      id: 'background', provider: 'claude', cwd: directory,
      approvalMode: 'ask', profileId: 'fictional',
    })
    db.prepare('UPDATE provider_session SET external_ref = ? WHERE id = ?').run(
      JSON.stringify({ provider: 'claude', sessionId: 'fictional-provider', cwd: directory, rotation: 0 }),
      'background',
    )
    let sequence = 0
    const newSessionId = () => 'fictional-background-' + ++sequence
    database = await composeSqliteHostDatabase(db, store, directory, Date.now, {
      startEventRetention() { throw new Error('this read fixture does not start retention') },
      drainReaders: () => host.closeAll(),
    }, newSessionId)
    catalogue = database.catalogue
    lookup = vi.fn(() => null)
    host = await RuntimeHost.create({
      ...database,
      databaseCompletions: database.completions,
      store,
      newSessionId,
      createRuntime: () => new FakeRuntime('claude'),
      ...ancestryHostDeps(directory),
      nativeTranscriptPath: lookup,
    })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await host.closeAll()
    await database.completions.seal()
    await database.lifecycle.close()
    rmSync(directory, { recursive: true, force: true })
  })

  it('does not inspect provider files before the admitted resumable list resolves', async () => {
    const rows = await catalogue.resumable()
    expect(rows.map((row) => row.sessionId)).toEqual(['background'])
    let release!: (rows: ResumableSession[]) => void
    const pending = new Promise<ResumableSession[]>((resolve) => { release = resolve })
    let reached!: () => void
    const entered = new Promise<void>((resolve) => { reached = resolve })
    vi.spyOn(catalogue, 'resumable').mockImplementation(() => { reached(); return pending })
    const legacy = vi.spyOn(store, 'resumable').mockImplementation(() => {
      throw new Error('legacy resumable list bypassed the module')
    })
    const answer = host.adoptSessions()
    try {
      expect(await Promise.race([entered.then(() => 'entered'), answer.then(() => 'returned')])).toBe('entered')
      expect(lookup).not.toHaveBeenCalled()
      release(rows)
      expect(await answer).toMatchObject({ imported: 0 })
      expect(lookup).toHaveBeenCalledOnce()
      expect(legacy).not.toHaveBeenCalled()
    } finally {
      release(rows)
      await Promise.allSettled([answer])
    }
  })

  it('retains admitted background ownership until the list settles and then honors cancellation', async () => {
    const rows = await catalogue.resumable()
    expect(rows).toHaveLength(1)
    let release!: (rows: ResumableSession[]) => void
    const pending = new Promise<ResumableSession[]>((resolve) => { release = resolve })
    let reached!: () => void
    const entered = new Promise<void>((resolve) => { reached = resolve })
    vi.spyOn(catalogue, 'resumable').mockImplementation(() => { reached(); return pending })
    const answer = host.adoptSessions()
    try {
      expect(await Promise.race([entered.then(() => 'entered'), answer.then(() => 'returned')])).toBe('entered')
      host.stopSweeping()
      let drained = false
      const drain = host.drainArchiveWork().then(() => { drained = true })
      await Promise.resolve()
      expect(drained).toBe(false)
      release(rows)
      expect(await answer).toMatchObject({ imported: 0 })
      await drain
      expect(lookup).not.toHaveBeenCalled()
    } finally {
      release(rows)
      await Promise.allSettled([answer])
    }
  })

  it('preserves a list-read failure instead of answering a successful empty import pass', async () => {
    const failure = new Error('fictional catalogue read failed')
    vi.spyOn(catalogue, 'resumable').mockRejectedValue(failure)
    await expect(host.adoptSessions()).rejects.toBe(failure)
    await host.drainArchiveWork()
    expect(lookup).not.toHaveBeenCalled()
  })

  it('rechecks quit after an older-model catalogue read before any native file or model write', async () => {
    const rows = await catalogue.recorded()
    expect(rows).toHaveLength(1)
    let release!: (rows: RecordedSession[]) => void
    const pending = new Promise<RecordedSession[]>((resolve) => { release = resolve })
    let reached!: () => void
    const entered = new Promise<void>((resolve) => { reached = resolve })
    vi.spyOn(catalogue, 'recorded').mockImplementation(() => { reached(); return pending })
    const legacy = vi.spyOn(store, 'recorded').mockImplementation(() => {
      throw new Error('legacy recorded list bypassed the module')
    })
    const write = vi.spyOn(store, 'setReportedModel')
    const answer = host.recordWhatTheOlderOnesRan()
    try {
      expect(await Promise.race([entered.then(() => 'entered'), answer.then(() => 'returned')])).toBe('entered')
      const close = host.closeAll()
      release(rows)
      expect(await answer).toEqual({ recorded: 0, noRecordLeft: 0 })
      await close
      expect(lookup).not.toHaveBeenCalled()
      expect(write).not.toHaveBeenCalled()
      expect(legacy).not.toHaveBeenCalled()
    } finally {
      release(rows)
      await Promise.allSettled([answer])
    }
  })

  it('rechecks the closed import gate after awaiting one recorded conversation', async () => {
    const row = await catalogue.find('background')
    expect(row).not.toBeNull()
    let release!: (row: ResumableSession | null) => void
    const pending = new Promise<ResumableSession | null>((resolve) => { release = resolve })
    let reached!: () => void
    const entered = new Promise<void>((resolve) => { reached = resolve })
    vi.spyOn(catalogue, 'find').mockImplementation(() => { reached(); return pending })
    const legacy = vi.spyOn(store, 'find').mockImplementation(() => {
      throw new Error('legacy single-row read bypassed the module')
    })
    const answer = host.importRecordedSession('background')
    try {
      expect(await Promise.race([entered.then(() => 'entered'), answer.then(() => 'returned')])).toBe('entered')
      host.stopSweeping()
      release(row)
      expect(await answer).toMatchObject({ outcome: 'refused', readable: false })
      expect(lookup).not.toHaveBeenCalled()
      expect(legacy).not.toHaveBeenCalled()
    } finally {
      release(row)
      await Promise.allSettled([answer])
    }
  })

  it('keeps a failed single-row read distinct from an unknown conversation', async () => {
    const failure = new Error('fictional single-row read failed')
    vi.spyOn(catalogue, 'find').mockRejectedValue(failure)
    await expect(host.importRecordedSession('background')).rejects.toBe(failure)
    expect(lookup).not.toHaveBeenCalled()
  })
})
