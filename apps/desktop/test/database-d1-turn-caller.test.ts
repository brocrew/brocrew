import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { PersistedEvent } from '../src/main/db/ledger-row-types'
import type { LedgerPages, LedgerScheduleReading, LedgerWorkerReading } from '../src/main/database'
import { composeSqliteHostDatabase } from '../src/main/database/sqlite/host-composition'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { NO_DISCOVERY } from '../src/main/adopt/discover-sessions'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('turn-as-sent consumes admitted asynchronous ledger pages', () => {
  let directory: string
  let db: AppDatabase
  let store: SessionStore
  let ledger: LedgerPages & LedgerScheduleReading & LedgerWorkerReading
  let host: RuntimeHost
  let database: Awaited<ReturnType<typeof composeSqliteHostDatabase>>

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), 'fictional-turn-pages-'))
    db = openDatabase(':memory:')
    applyMigrations(db, migrations)
    store = createSessionStore(db)
    store.create({
      id: 'turn-pages',
      provider: 'claude',
      cwd: directory,
      approvalMode: 'ask',
      profileId: 'fictional',
    })
    db.prepare('UPDATE provider_session SET external_ref = ? WHERE id = ?').run(
      JSON.stringify({ provider: 'claude', sessionId: 'fictional-provider', cwd: directory, rotation: 0 }),
      'turn-pages',
    )
    let sequence = 0
    const newSessionId = () => 'fictional-turn-' + ++sequence
    database = await composeSqliteHostDatabase(db, store, directory, Date.now, {
      startEventRetention() { throw new Error('this read fixture does not start retention') },
      drainReaders: () => host.closeAll(),
    }, newSessionId)
    ledger = database.ledger
    host = await RuntimeHost.create({
      ...database,
      databaseCompletions: database.completions,
      store,
      newSessionId,
      work: database.work,
      catalogue: database.catalogue,
      ledger,
      createRuntime: () => new FakeRuntime('claude'),
      discoverSessions: NO_DISCOVERY,
      resolveCwd: () => directory,
      prepareProviderHome: () => directory,
      providerHomePath: () => directory,
      nativeTranscriptPath: () => null,
      exportDirectory: () => directory,
      readProviderConfig: () => ({
        home: directory,
        homeEnv: 'CLAUDE_CONFIG_DIR',
        model: 'fictional',
        authNote: null,
        files: [],
      }),
    })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await host.closeAll()
    await database.completions.seal()
    await database.lifecycle.close()
    rmSync(directory, { recursive: true, force: true })
  })

  it('waits for the admitted page result and does not fall back to a synchronous read', async () => {
    let release!: (rows: PersistedEvent[]) => void
    const pending = new Promise<PersistedEvent[]>((resolve) => { release = resolve })
    let reached!: () => void
    const entered = new Promise<void>((resolve) => { reached = resolve })
    const page = vi.spyOn(ledger, 'eventsFrom').mockImplementation(() => {
      reached()
      return pending
    })
    const legacy = vi.spyOn(store, 'eventsFrom').mockImplementation(() => {
      throw new Error('a synchronous page bypassed the module')
    })
    const result = host.turnAsSent('turn-pages', 7)
    try {
      const first = await Promise.race([
        entered.then(() => 'page-entered'),
        result.then(() => 'returned'),
      ])
      release([])
      expect(first).toBe('page-entered')
      expect(await result).toEqual({ found: false, why: 'There is no message at that place.' })
      expect(page).toHaveBeenCalledOnce()
      expect(legacy).not.toHaveBeenCalled()
    } finally {
      release([])
      await Promise.allSettled([result])
    }
  })

  it('preserves the existing failure answer and real module error text', async () => {
    vi.spyOn(ledger, 'eventsFrom').mockRejectedValue(new Error('fictional ledger read failed'))
    const legacy = vi.spyOn(store, 'eventsFrom').mockImplementation(() => {
      throw new Error('a legacy fallback ran')
    })
    expect(await host.turnAsSent('turn-pages', 7)).toEqual({
      found: false,
      why: 'The provider’s record could not be read: Error: fictional ledger read failed',
    })
    expect(legacy).not.toHaveBeenCalled()
  })
})
