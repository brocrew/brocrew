import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
let db: AppDatabase
let store: SessionStore
let now: ReturnType<typeof vi.fn<() => number>>

beforeEach(() => {
  db = openDatabase(':memory:')
  applyMigrations(db, migrations)
  now = vi.fn(() => 1_800_000_000_000)
  store = createSessionStore(db, now)
  store.create({
    id: 'recorded-model',
    provider: 'claude',
    cwd: '/fictional/work',
    approvalMode: 'ask',
    profileId: 'fictional',
  })
  store.setModel('recorded-model', 'person-selected')
  store.setReasoningEffort('recorded-model', 'medium')
  store.aPersonSetItsModelOrEffort('recorded-model', 42)
  store.setReportedModel('recorded-model', 'provider-reported', 'high')
  now.mockClear()
})

afterEach(() => {
  db.close()
})

it('reads all five model fields, null for an unknown conversation, and a report changes only the reported pair', () => {
  expect(store.whatItRunsOn('recorded-model')).toEqual({
    model: 'person-selected',
    reasoningEffort: 'medium',
    aPersonChoseItAt: 42,
    reportedModel: 'provider-reported',
    reportedEffort: 'high',
  })
  expect(store.whatItRunsOn('missing')).toBeNull()
  store.setReportedModel('recorded-model', 'next-provider-report', null)
  expect(store.whatItRunsOn('recorded-model')).toEqual({
    model: 'person-selected',
    reasoningEffort: 'medium',
    aPersonChoseItAt: 42,
    reportedModel: 'next-provider-report',
    reportedEffort: null,
  })
  expect(now).not.toHaveBeenCalled()
})
