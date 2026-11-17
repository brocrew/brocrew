import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { LedgerHistoryPages } from '../src/main/database/ledger'
import { createSqliteHistoryPages } from '../src/main/database/sqlite/ledger/history-pages'
import { WorkAncestryRead } from '../src/main/runtime/work-ancestry'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const options = { turns: 1, maxEvents: 10 }

describe('one materialized history page and its prospective ancestry effect', () => {
  let db: AppDatabase
  let store: SessionStore
  let pages: LedgerHistoryPages

  beforeEach(() => {
    db = openDatabase(':memory:')
    applyMigrations(db, migrations)
    store = createSessionStore(db)
    store.create({
      id: 'history-page',
      provider: 'codex',
      cwd: '/fictional-history-page',
      approvalMode: 'ask',
      profileId: 'fictional',
    })
    store.append('history-page', 0, { type: 'user_turn', text: 'Question', humanInitiated: true }, 100)
    store.append('history-page', 1, { type: 'tool_call', id: 'read', name: 'Read', summary: 'File' }, 101)
    store.append('history-page', 2, { type: 'tool_result', id: 'read', summary: 'Content', ok: true }, 102)
    store.append('history-page', 3, { type: 'assistant_message', text: 'Answer', phase: 'final' }, 103)
    store.append('history-page', 4, { type: 'turn', state: 'completed' }, 104)
    pages = createSqliteHistoryPages(store)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (db.open) db.close()
  })

  it('keeps bounded row times, ancestry, human answers and page facts', async () => {
    const result = await pages.read('history-page', options)
    if (!result.ok) throw result.error
    expect(result.page.entries.map((row) => [row.ordinal, row.at])).toEqual([
      [0, 100], [1, 101], [2, 102], [3, 103], [4, 104],
    ])
    expect(result.page).toMatchObject({ from: 0, hasOlder: false, turnAligned: true })
    expect(result.page.humanAnswers).toEqual(store.latestHumanAnswers('history-page'))
    expect(result.page.entries.find((row) => row.ordinal === 3)?.humanFinal).toEqual(
      store.humanFinalsInWindow('history-page', 0, 4).get(3),
    )
    expect(result.ancestry?.seed).toMatchObject({ from: 0, through: 4 })
    expect(result.ancestry?.rows.map((row) => row.ordinal)).toEqual([0, 1, 2, 3, 4])
  })

  it('reuses the identical existing latest-page seed without another ancestry query', async () => {
    const first = await pages.read('history-page', options)
    if (!first.ok) throw first.error
    if (first.ancestry === undefined) throw new Error('fixture has no ancestry epoch')
    const query = vi.spyOn(store, 'ancestryContext')
    const result = await pages.read('history-page', options, first.ancestry.seed)
    expect(result).toEqual(first)
    expect(query).not.toHaveBeenCalled()
  })

  it('does not reuse a latest-page seed or read latest human answers for an earlier page', async () => {
    const first = await pages.read('history-page', options)
    if (!first.ok) throw first.error
    const ancestry = vi.spyOn(store, 'ancestryContext')
    const latest = vi.spyOn(store, 'latestHumanAnswers')
    const result = await pages.read('history-page', { ...options, before: 5 }, first.ancestry?.seed)
    if (!result.ok) throw result.error
    expect(ancestry).toHaveBeenCalledOnce()
    expect(latest).not.toHaveBeenCalled()
    expect(result.page.humanAnswers).toBeUndefined()
  })

  it.each(['humanFinalsInWindow', 'latestHumanAnswers'] as const)(
    'retains the reached ancestry effect and exact %s failure',
    async (method) => {
      const failure = Object.assign(new Error('fictional human query failed'), {
        name: 'SqliteError', code: 'SQLITE_BUSY',
      })
      vi.spyOn(store, method).mockImplementation(() => { throw failure })
      const result = await pages.read('history-page', options)
      expect(result.ok).toBe(false)
      if (result.ok) throw new Error('a failed human query answered successfully')
      expect(result.error).toBe(failure)
      expect(result.ancestry?.seed).toMatchObject({ from: 0, through: 4 })
      expect(result).not.toHaveProperty('page')
    },
  )

  it('returns no prospective effect when an earlier ancestry query fails', async () => {
    const failure = new Error('fictional ancestry read failed')
    vi.spyOn(store, 'ancestryContext').mockImplementation(() => { throw failure })
    const human = vi.spyOn(store, 'humanFinalsInWindow')
    expect(await pages.read('history-page', options)).toEqual({ ok: false, error: failure })
    expect(human).not.toHaveBeenCalled()
  })

  it('returns no effect when pure ancestry projection fails before the old mutation point', async () => {
    const failure = new Error('fictional ancestry projection failed')
    vi.spyOn(WorkAncestryRead.prototype, 'seed').mockImplementation(() => { throw failure })
    const human = vi.spyOn(store, 'humanFinalsInWindow')
    expect(await pages.read('history-page', options)).toEqual({ ok: false, error: failure })
    expect(human).not.toHaveBeenCalled()
  })
})
