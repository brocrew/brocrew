import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { DigestReading } from '../src/shared/digest'
import type { LedgerDigest } from '../src/main/database'
import { composeSqliteHostDatabase } from '../src/main/database/sqlite/host-composition'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { ancestryHostDeps } from './lib/work-ancestry-fixture'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('the host consumes only the promised semantic digest reading', () => {
  let directory: string
  let db: AppDatabase
  let store: SessionStore
  let digest: LedgerDigest
  let host: RuntimeHost
  let database: Awaited<ReturnType<typeof composeSqliteHostDatabase>>

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), 'fictional-digest-caller-'))
    db = openDatabase(':memory:')
    applyMigrations(db, migrations)
    store = createSessionStore(db)
    let sequence = 0
    const newSessionId = () => 'fictional-digest-' + ++sequence
    database = await composeSqliteHostDatabase(db, store, directory, Date.now, {
      startEventRetention() { throw new Error('this read fixture does not start retention') },
      drainReaders: () => host.closeAll(),
    }, newSessionId)
    digest = database.digest
    host = await RuntimeHost.create({
      ...database,
      databaseCompletions: database.completions,
      store,
      newSessionId,
      createRuntime: () => new FakeRuntime('codex'),
      ...ancestryHostDeps(directory),
    })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await host.closeAll()
    await database.completions.seal()
    await database.lifecycle.close()
    rmSync(directory, { recursive: true, force: true })
  })

  it('waits for the complete reading without a synchronous ledger bypass', async () => {
    const reading = await digest.read(100, 200)
    let release!: (value: DigestReading) => void
    const pending = new Promise<DigestReading>((resolve) => { release = resolve })
    const read = vi.spyOn(digest, 'read').mockReturnValue(pending)
    const legacy = vi.spyOn(store, 'digestWindow').mockImplementation(() => {
      throw new Error('a synchronous digest bypassed the module')
    })
    const answer = host.digest(100, 200)
    try {
      let settled = false
      void answer.then(() => { settled = true }, () => { settled = true })
      await Promise.resolve()
      expect(read).toHaveBeenCalledWith(100, 200)
      expect(settled).toBe(false)
      release(reading)
      expect(await answer).toEqual(reading)
      expect(legacy).not.toHaveBeenCalled()
    } finally {
      release(reading)
      await Promise.allSettled([answer])
    }
  })

  it('propagates the real module failure without an empty answer or fallback read', async () => {
    const failure = Object.assign(new Error('fictional digest native failure'), { code: 'SQLITE_BUSY' })
    vi.spyOn(digest, 'read').mockRejectedValue(failure)
    const legacy = vi.spyOn(store, 'digestWindow').mockImplementation(() => {
      throw new Error('a legacy fallback ran')
    })
    await expect(host.digest(100, 200)).rejects.toBe(failure)
    expect(legacy).not.toHaveBeenCalled()
  })
})
