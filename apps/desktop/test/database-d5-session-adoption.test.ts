import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { DiscoveredSessionSource, SessionAdoptionFacts } from '../src/main/database/session-adoption'
import { createSqliteSessionAdoption } from '../src/main/database/sqlite/agents/session-adoption'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const source: DiscoveredSessionSource = {
  provider: 'claude', sessionId: 'provider-thread', cwd: '/fictional/work',
  profileId: 'fictional', updatedAt: 2000, createdAt: 1000,
}
const current: SessionAdoptionFacts = { runningSessionIds: [], registered: [] }
let db: AppDatabase
let store: SessionStore
let now: ReturnType<typeof vi.fn<() => number>>

beforeEach(() => {
  db = openDatabase(':memory:')
  applyMigrations(db, migrations)
  now = vi.fn(() => 1_800_000_000_000)
  store = createSessionStore(db, now)
  now.mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
  db.close()
})

it('calls the same store once and allocates the ID and native clock only at the new-child branch', async () => {
  const order: string[] = []
  const nativeFind = store.findByProviderRef
  const find = vi.spyOn(store, 'findByProviderRef').mockImplementation((...args) => {
    order.push('find')
    return nativeFind(...args)
  })
  const nativeAdopt = store.adopt
  const adopt = vi.spyOn(store, 'adopt').mockImplementation((record) => {
    order.push('adopt')
    nativeAdopt(record)
  })
  now.mockImplementation(() => { order.push('clock'); return 1_800_000_000_000 })
  const nextId = vi.fn(() => { order.push('id'); return 'adopted-child' })
  const command = createSqliteSessionAdoption(store, nextId)
  expect(nextId).not.toHaveBeenCalled()
  const child = { depth: 1, nickname: 'child' }
  const answer = command.adoptDiscoveredSession({ ...source, child }, current)
  expect(answer).toBeInstanceOf(Promise)
  expect(await answer).toEqual({ adopted: 1, alreadyKnown: 0, named: 0, descentsLearned: 1 })
  expect(order).toEqual(['find', 'id', 'adopt', 'clock'])
  expect(find.mock.calls).toEqual([['claude', 'provider-thread']])
  expect(adopt.mock.calls).toEqual([[{ id: 'adopted-child', ...source, child }]])
  expect(nextId).toHaveBeenCalledTimes(1)
  expect(store.find('adopted-child')).toMatchObject({
    provider: 'claude', profileId: 'fictional', createdAt: 1000, updatedAt: 2000,
    adoptedAt: 1_800_000_000_000, child,
    ref: { provider: 'claude', sessionId: 'provider-thread', cwd: '/fictional/work', rotation: 0 },
  })
})

it('retains launch-ID fallback and names a non-running known launch before refresh without an ID', async () => {
  store.create({
    id: 'known-launch', provider: 'claude', cwd: source.cwd,
    profileId: source.profileId, approvalMode: 'ask', launchedAs: source.sessionId,
  })
  now.mockClear()
  const order: string[] = []
  const nativeFind = store.findByProviderRef
  vi.spyOn(store, 'findByProviderRef').mockImplementation((...args) => {
    order.push('find'); return nativeFind(...args)
  })
  const nativeName = store.nameItsLaunch
  vi.spyOn(store, 'nameItsLaunch').mockImplementation((...args) => {
    order.push('name'); return nativeName(...args)
  })
  const nativeRefresh = store.refreshAdopted
  vi.spyOn(store, 'refreshAdopted').mockImplementation((...args) => {
    order.push('refresh'); return nativeRefresh(...args)
  })
  const nextId = vi.fn(() => 'must-not-be-used')
  const command = createSqliteSessionAdoption(store, nextId)
  expect(await command.adoptDiscoveredSession(source, current)).toEqual({
    adopted: 0, alreadyKnown: 1, named: 1, descentsLearned: 0,
  })
  expect(order).toEqual(['find', 'name', 'refresh'])
  expect(store.find('known-launch')?.ref).toEqual({
    provider: 'claude', sessionId: 'provider-thread', cwd: '/fictional/work', rotation: 0,
  })
  expect(nextId).not.toHaveBeenCalled()
  expect(now).not.toHaveBeenCalled()
})

it('skips naming an app-running known row but still refreshes its original adopted descent', async () => {
  store.adopt({ id: 'known-adopted', ...source })
  now.mockClear()
  const name = vi.spyOn(store, 'nameItsLaunch')
  const refresh = vi.spyOn(store, 'refreshAdopted')
  const nextId = vi.fn(() => 'must-not-be-used')
  const command = createSqliteSessionAdoption(store, nextId)
  const child = { depth: 1, nickname: 'learned-child' }
  expect(await command.adoptDiscoveredSession({ ...source, child }, {
    runningSessionIds: ['known-adopted'], registered: [],
  })).toEqual({ adopted: 0, alreadyKnown: 1, named: 0, descentsLearned: 1 })
  expect(name).not.toHaveBeenCalled()
  expect(refresh.mock.calls).toEqual([['known-adopted', 2000, child]])
  expect(store.find('known-adopted')?.child).toEqual(child)
  expect(nextId).not.toHaveBeenCalled()
  expect(now).not.toHaveBeenCalled()
})

it('retains both registered ref and cwd exclusions independently of app-running facts', async () => {
  const find = vi.spyOn(store, 'findByProviderRef')
  const name = vi.spyOn(store, 'nameItsLaunch')
  const refresh = vi.spyOn(store, 'refreshAdopted')
  const adopt = vi.spyOn(store, 'adopt')
  const nextId = vi.fn(() => 'must-not-be-used')
  const command = createSqliteSessionAdoption(store, nextId)
  expect(await command.adoptDiscoveredSession(source, {
    runningSessionIds: [],
    registered: [{ provider: 'claude', sessionId: source.sessionId, cwd: '/another' }],
  })).toEqual({ adopted: 0, alreadyKnown: 1, named: 0, descentsLearned: 0 })
  expect(await command.adoptDiscoveredSession(source, {
    runningSessionIds: [],
    registered: [{ provider: 'claude', sessionId: 'another-ref', cwd: source.cwd }],
  })).toEqual({ adopted: 0, alreadyKnown: 1, named: 0, descentsLearned: 0 })
  expect(find.mock.calls).toEqual([['claude', 'provider-thread'], ['claude', 'provider-thread']])
  expect(name).not.toHaveBeenCalled()
  expect(refresh).not.toHaveBeenCalled()
  expect(adopt).not.toHaveBeenCalled()
  expect(nextId).not.toHaveBeenCalled()
  expect(now).not.toHaveBeenCalled()
})

it('keeps a committed name when refresh fails and performs a fresh next attempt', async () => {
  store.create({
    id: 'known-launch', provider: 'claude', cwd: source.cwd,
    profileId: source.profileId, approvalMode: 'ask', launchedAs: source.sessionId,
  })
  now.mockClear()
  const cause = new Error('fictional refresh failed after naming')
  const refresh = vi.spyOn(store, 'refreshAdopted').mockImplementationOnce(() => { throw cause })
  const nextId = vi.fn(() => 'must-not-be-used')
  const command = createSqliteSessionAdoption(store, nextId)
  await expect(command.adoptDiscoveredSession(source, current)).rejects.toBe(cause)
  expect(store.find('known-launch')?.ref.sessionId).toBe('provider-thread')
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(await command.adoptDiscoveredSession(source, current)).toEqual({
    adopted: 0, alreadyKnown: 1, named: 0, descentsLearned: 0,
  })
  expect(refresh).toHaveBeenCalledTimes(2)
  expect(nextId).not.toHaveBeenCalled()
  expect(now).not.toHaveBeenCalled()
})

it('keeps an ID failure unchanged without adopting and allocates anew only on an explicit next attempt', async () => {
  const cause = new Error('fictional ID failed')
  const nextId = vi.fn(() => 'next-attempt').mockImplementationOnce(() => { throw cause })
  const adopt = vi.spyOn(store, 'adopt')
  const command = createSqliteSessionAdoption(store, nextId)
  await expect(command.adoptDiscoveredSession(source, current)).rejects.toBe(cause)
  expect(nextId).toHaveBeenCalledTimes(1)
  expect(adopt).not.toHaveBeenCalled()
  expect(store.recorded()).toEqual([])
  expect(now).not.toHaveBeenCalled()
  expect(await command.adoptDiscoveredSession(source, current)).toEqual({
    adopted: 1, alreadyKnown: 0, named: 0, descentsLearned: 0,
  })
  expect(nextId).toHaveBeenCalledTimes(2)
  expect(adopt.mock.calls).toEqual([[{ id: 'next-attempt', ...source }]])
  expect(now).toHaveBeenCalledTimes(1)
})

it('preserves a lookup failure and performs no later call or ID allocation', async () => {
  const cause = new Error('fictional lookup failed')
  vi.spyOn(store, 'findByProviderRef').mockImplementationOnce(() => { throw cause })
  const name = vi.spyOn(store, 'nameItsLaunch')
  const refresh = vi.spyOn(store, 'refreshAdopted')
  const adopt = vi.spyOn(store, 'adopt')
  const nextId = vi.fn(() => 'must-not-be-used')
  await expect(createSqliteSessionAdoption(store, nextId).adoptDiscoveredSession(source, current)).rejects.toBe(cause)
  expect(name).not.toHaveBeenCalled()
  expect(refresh).not.toHaveBeenCalled()
  expect(adopt).not.toHaveBeenCalled()
  expect(nextId).not.toHaveBeenCalled()
  expect(now).not.toHaveBeenCalled()
})

it('preserves a naming failure without refreshing, allocating or adopting', async () => {
  store.create({
    id: 'known-launch', provider: 'claude', cwd: source.cwd,
    profileId: source.profileId, approvalMode: 'ask', launchedAs: source.sessionId,
  })
  now.mockClear()
  const cause = new Error('fictional name failed')
  vi.spyOn(store, 'nameItsLaunch').mockImplementationOnce(() => { throw cause })
  const refresh = vi.spyOn(store, 'refreshAdopted')
  const adopt = vi.spyOn(store, 'adopt')
  const nextId = vi.fn(() => 'must-not-be-used')
  await expect(createSqliteSessionAdoption(store, nextId).adoptDiscoveredSession(source, current)).rejects.toBe(cause)
  expect(store.find('known-launch')).toBeNull()
  expect(refresh).not.toHaveBeenCalled()
  expect(adopt).not.toHaveBeenCalled()
  expect(nextId).not.toHaveBeenCalled()
  expect(now).not.toHaveBeenCalled()
})

it('preserves an adopt failure after the original ID branch and does not return successful row facts', async () => {
  const cause = new Error('fictional adopt failed')
  const nextId = vi.fn(() => 'allocated-once')
  const adopt = vi.spyOn(store, 'adopt').mockImplementationOnce(() => { throw cause })
  await expect(createSqliteSessionAdoption(store, nextId).adoptDiscoveredSession(source, current)).rejects.toBe(cause)
  expect(nextId).toHaveBeenCalledTimes(1)
  expect(adopt.mock.calls).toEqual([[{ id: 'allocated-once', ...source }]])
  expect(store.recorded()).toEqual([])
  expect(now).not.toHaveBeenCalled()
})
