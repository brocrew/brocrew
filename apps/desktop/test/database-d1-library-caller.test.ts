import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { RecordedSession, SessionCatalogue } from '../src/main/database'
import { composeSqliteHostDatabase } from '../src/main/database/sqlite/host-composition'
import { readLibrary } from '../src/main/library/session-library'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { NO_DISCOVERY } from '../src/main/adopt/discover-sessions'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('the library consumes the async catalogue facet', () => {
  let directory: string
  let db: AppDatabase
  let catalogue: SessionCatalogue
  let store: SessionStore
  let host: RuntimeHost
  let database: Awaited<ReturnType<typeof composeSqliteHostDatabase>>

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), 'fictional-catalogue-wire-'))
    db = openDatabase(':memory:')
    applyMigrations(db, migrations)
    store = createSessionStore(db)
    store.create({
      id: 'catalogue-wired',
      provider: 'codex',
      cwd: '/fictional-catalogue-wire',
      approvalMode: 'ask',
      profileId: 'fictional',
    })
    let sequence = 0
    const newSessionId = () => 'fictional-library-' + ++sequence
    database = await composeSqliteHostDatabase(db, store, directory, Date.now, {
      startEventRetention() { throw new Error('this read fixture does not start retention') },
      drainReaders: () => host.closeAll(),
    }, newSessionId)
    catalogue = database.catalogue
    host = await RuntimeHost.create({
      ...database,
      databaseCompletions: database.completions,
      store,
      newSessionId,
      work: database.work,
      catalogue,
      createRuntime: () => new FakeRuntime('codex'),
      discoverSessions: NO_DISCOVERY,
      resolveCwd: () => '/fictional-catalogue-wire',
      prepareProviderHome: () => '/fictional-catalogue-wire',
      providerHomePath: () => '/fictional-catalogue-wire',
      nativeTranscriptPath: () => null,
      exportDirectory: () => '/fictional-catalogue-wire',
      readProviderConfig: () => ({
        home: '/fictional-catalogue-wire',
        homeEnv: 'CODEX_HOME',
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

  it('reads native rows through the public Promise facet rather than the legacy getter', async () => {
    const rows = await catalogue.recorded()
    const read = vi.spyOn(catalogue, 'recorded').mockResolvedValue(rows)
    const legacy = vi.spyOn(store, 'recorded').mockImplementation(() => {
      throw new Error('the library must use the async catalogue')
    })
    const page = await host.listLibrary()
    expect(page.entries.map((entry) => entry.recordId)).toEqual(['catalogue-wired'])
    expect(read).toHaveBeenCalledOnce()
    expect(legacy).not.toHaveBeenCalled()
  })

  it('awaits the materialized database result before reading provider sources', async () => {
    let resolve!: (rows: RecordedSession[]) => void
    const pending = new Promise<RecordedSession[]>((done) => {
      resolve = done
    })
    const order: string[] = []
    const rows = await catalogue.recorded()
    const reading = readLibrary({
      recorded: () => {
        order.push('catalogue')
        return pending
      },
      userHomeSessions: () => {
        order.push('homes')
        return { found: [], skipped: [] }
      },
      indexedDescriptions: async () => {
        order.push('descriptions')
        return new Map()
      },
      archivedAt: () => null,
    })
    expect(order).toEqual(['catalogue'])
    resolve(rows)
    expect((await reading).entries.map((entry) => entry.recordId)).toEqual(['catalogue-wired'])
    expect(order).toEqual(['catalogue', 'homes', 'descriptions'])
  })

  it('propagates a catalogue failure without reading provider sources or answering empty', async () => {
    const failure = new Error('fictional catalogue read failed')
    const homes = vi.fn(() => ({ found: [], skipped: [] }))
    const descriptions = vi.fn(async () => new Map())
    await expect(readLibrary({
      recorded: async () => {
        throw failure
      },
      userHomeSessions: homes,
      indexedDescriptions: descriptions,
      archivedAt: () => null,
    })).rejects.toBe(failure)
    expect(homes).not.toHaveBeenCalled()
    expect(descriptions).not.toHaveBeenCalled()
  })

  it('retains synchronous materialized rows supplied to the pure library merge', async () => {
    const rows = store.recorded()
    const page = await readLibrary({
      recorded: () => rows,
      userHomeSessions: () => ({ found: [], skipped: [] }),
      indexedDescriptions: async () => new Map(),
      archivedAt: () => null,
    })
    expect(page.entries.map((entry) => entry.recordId)).toEqual(['catalogue-wired'])
  })
})
