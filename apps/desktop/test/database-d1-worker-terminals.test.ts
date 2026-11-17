import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { LedgerWorkerReading } from '../src/main/database/ledger-workers'
import { createSqliteWorkerTerminalReader } from '../src/main/database/sqlite/ledger/worker-terminals'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('worker terminal facts bind the existing complete native reader', () => {
  let db: AppDatabase
  let store: SessionStore
  let reading: LedgerWorkerReading

  beforeEach(() => {
    db = openDatabase(':memory:')
    applyMigrations(db, migrations)
    store = createSessionStore(db)
    for (const id of ['birth', 'terminal', 'other']) {
      store.create({
        id,
        provider: 'claude',
        cwd: '/fictional-worker-terminal',
        approvalMode: 'ask',
        profileId: 'fictional',
      })
    }
    store.append(
      'birth',
      store.nextOrdinal('birth'),
      { type: 'replaced_by', sessionId: 'terminal' },
      100,
    )
    reading = createSqliteWorkerTerminalReader(store)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (db.open) db.close()
  })

  it('returns native terminal proofs in caller order, retaining repeated births', async () => {
    expect(await reading.workerTerminals(['other', 'birth', 'terminal', 'birth'])).toEqual([
      { birth: 'other', status: 'complete', terminal: 'other' },
      { birth: 'birth', status: 'complete', terminal: 'terminal' },
      { birth: 'terminal', status: 'complete', terminal: 'terminal' },
      { birth: 'birth', status: 'complete', terminal: 'terminal' },
    ])
  })

  it('keeps original per-birth failures, continues valid proofs and does no read for empty input', async () => {
    const cause = { reason: 'native read failed' }
    const native = store.workerInItsPlace
    const read = vi.spyOn(store, 'workerInItsPlace').mockImplementation((birth) => {
      if (birth === 'failed') throw cause
      return native(birth)
    })
    expect(await reading.workerTerminals([])).toEqual([])
    expect(read).not.toHaveBeenCalled()
    const facts = await reading.workerTerminals(['birth', 'failed', 'other', 'missing'])
    expect(facts).toEqual([
      { birth: 'birth', status: 'complete', terminal: 'terminal' },
      { birth: 'failed', status: 'failed', cause },
      { birth: 'other', status: 'complete', terminal: 'other' },
      { birth: 'missing', status: 'failed', cause: expect.any(Error) },
    ])
    expect(facts[1]?.status === 'failed' && facts[1].cause).toBe(cause)
    expect(facts[3]?.status === 'failed' && facts[3].cause).toMatchObject({
      message: 'worker replacement record is missing',
    })
    expect(read.mock.calls.map(([birth]) => birth)).toEqual(['birth', 'failed', 'other', 'missing'])
  })
})
