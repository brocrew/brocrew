import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { LedgerAttachments } from '../src/main/database/ledger'
import { createSqliteAttachments } from '../src/main/database/sqlite/ledger/attachments'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const options = { turns: 1, maxEvents: 10 }

describe('one whole attachment database read', () => {
  let db: AppDatabase
  let store: SessionStore
  let attachments: LedgerAttachments

  beforeEach(() => {
    db = openDatabase(':memory:')
    applyMigrations(db, migrations)
    store = createSessionStore(db)
    store.create({
      id: 'attachment', provider: 'claude', cwd: '/fictional-attachment',
      approvalMode: 'ask', profileId: 'fictional',
    })
    store.append('attachment', 0, { type: 'user_turn', text: 'Question' }, 100)
    store.append('attachment', 1, { type: 'assistant_message', text: 'Answer', phase: 'final' }, 101)
    attachments = createSqliteAttachments(store)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (db.open) db.close()
  })

  it('reads an actual live row before the provider has supplied a resumable reference', async () => {
    expect(store.find('attachment')).toBeNull()
    const result = await attachments.read('attachment', options)
    expect(result.kind).toBe('recorded')
    if (result.kind !== 'recorded') throw new Error('fixture live row was lost')
    expect(result.row).toMatchObject({ sessionId: 'attachment', ref: null, profileId: 'fictional' })
    if (!result.history.ok) throw result.history.error
    expect(result.history.page.entries.map((row) => row.ordinal)).toEqual([0, 1])
  })

  it('does not invent history for a missing live row', async () => {
    const page = vi.spyOn(store, 'turnWindow')
    const human = vi.spyOn(store, 'latestHumanAnswers')
    expect(await attachments.read('missing', options)).toEqual({ kind: 'missing' })
    expect(page).not.toHaveBeenCalled()
    expect(human).not.toHaveBeenCalled()
  })

  it('rejects the original live-row failure before doing history work', async () => {
    const failure = Object.assign(new Error('fictional live row failure'), { code: 'SQLITE_BUSY' })
    vi.spyOn(store, 'findLive').mockImplementation(() => { throw failure })
    const page = vi.spyOn(store, 'turnWindow')
    await expect(attachments.read('attachment', options)).rejects.toBe(failure)
    expect(page).not.toHaveBeenCalled()
  })

  it('retains the reached ancestry effect with a late human-read error', async () => {
    const failure = Object.assign(new Error('fictional human failure'), { code: 'SQLITE_BUSY' })
    vi.spyOn(store, 'humanFinalsInWindow').mockImplementation(() => { throw failure })
    const result = await attachments.read('attachment', options)
    if (result.kind !== 'recorded') throw new Error('fixture live row was lost')
    expect(result.history.ok).toBe(false)
    if (result.history.ok) throw new Error('failed history answered successfully')
    expect(result.history.error).toBe(failure)
    expect(result.history.ancestry?.seed).toMatchObject({ from: 0, through: 1 })
  })

  it('reuses the same matching page seed without preparing another ancestry read', async () => {
    const first = await attachments.read('attachment', options)
    if (first.kind !== 'recorded') throw new Error('fixture live row was lost')
    if (!first.history.ok) throw first.history.error
    if (first.history.ancestry === undefined) throw new Error('fixture has no ancestry epoch')
    const ancestry = vi.spyOn(store, 'ancestryContext')
    expect(await attachments.read('attachment', options, first.history.ancestry.seed)).toEqual(first)
    expect(ancestry).not.toHaveBeenCalled()
  })

  it('materializes every native stage without an intermediate suspension', async () => {
    const order: string[] = []
    const read = createSqliteAttachments({
      findLive(id) { order.push('live'); return store.findLive(id) },
      recordedOne(id) { order.push('provider'); return store.recordedOne(id) },
      turnWindow(id, query) { order.push('window'); return store.turnWindow(id, query) },
      ancestryContext(id, page, through, budget) {
        order.push('ancestry')
        return store.ancestryContext(id, page, through, budget)
      },
      humanFinalsInWindow(id, from, through) {
        order.push('finals')
        return store.humanFinalsInWindow(id, from, through)
      },
      latestHumanAnswers(id) { order.push('latest'); return store.latestHumanAnswers(id) },
    })
    const result = read.read('attachment', options)
    expect(order).toEqual(['live', 'provider', 'window', 'ancestry', 'finals', 'latest'])
    expect((await result).kind).toBe('recorded')
  })

  it('rejects a closed native reader instead of reporting a missing live row', async () => {
    db.close()
    await expect(attachments.read('attachment', options)).rejects.toThrow()
  })
})
