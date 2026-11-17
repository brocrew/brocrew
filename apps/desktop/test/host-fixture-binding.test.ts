import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime'
import type { RuntimeHostDeps } from '../src/main/runtime/runtime-host'
import type { KeptProfileExecution } from '../src/main/profile-execution-file'
import { createSessionStore } from '../src/main/db/session-store'
import { createDatabaseCompletionOrder } from '../src/main/database/frontend/completion-order'
import { fixtureDatabase, fixtureFolder, fixtureHostDeps, fixtureHostPaths,
  fixtureProviderConfig } from './lib/host-fixture'

let folder: string
let database: ReturnType<typeof fixtureDatabase>
let store: ReturnType<typeof createSessionStore>
const now = vi.fn(() => 100)
const nextId = vi.fn(() => 'adopted')

beforeEach(() => {
  now.mockReset().mockReturnValue(100)
  nextId.mockReset().mockReturnValue('adopted')
  folder = fixtureFolder('host-fixture-binding-')
  database = fixtureDatabase(folder)
  store = createSessionStore(database, now)
  now.mockClear()
  nextId.mockClear()
})
afterEach(() => {
  vi.restoreAllMocks()
  database.close()
  rmSync(folder, { recursive: true, force: true })
})

function input() {
  return {
    ...fixtureHostPaths(() => folder),
    store,
    now,
    newSessionId: nextId,
    createRuntime: () => new FakeRuntime('claude'),
    readProviderConfig: fixtureProviderConfig,
  }
}

it('binds real required facets to the supplied writer without an eager read, clock or ID', async () => {
  const deps: RuntimeHostDeps = fixtureHostDeps(input())
  expect(deps.store).toBe(store)
  expect(now).not.toHaveBeenCalled()
  expect(nextId).not.toHaveBeenCalled()
  store.create({ id: 'one', provider: 'claude', profileId: 'fixture', cwd: folder, approvalMode: 'ask' })
  expect(await deps.catalogue.find('one')).toEqual(store.find('one'))
  await deps.sessionModels.setReportedModel('one', 'reported', null)
  expect(store.whatItRunsOn('one')).toMatchObject({ reportedModel: 'reported' })
  expect(await deps.ledger.eventsFrom('one', 0, 10)).toEqual(store.eventsFrom('one', 0, 10))
  expect(await deps.ledger.scheduleEvidenceRows('one')).toEqual(store.scheduleEvidenceRows('one'))
  expect(await deps.ledger.lastStatusAt('one')).toBe(store.lastStatusAt('one'))
  expect(await deps.notes.currentOwnNotesOf('absent')).toBeNull()
  expect(deps.historyPages.read).toBeTypeOf('function')
  expect(deps.attachments.read).toBeTypeOf('function')
  expect(deps.digest.read).toBeTypeOf('function')
})

it('preserves every supplied module override and the original clock and ID functions', async () => {
  const modules = fixtureHostDeps(input())
  const recorded = vi.fn(async () => [])
  const catalogue = { ...modules.catalogue, recorded }
  const bound = fixtureHostDeps({ ...input(), ...modules, catalogue })
  for (const key of ['work', 'notes', 'attachments', 'digest', 'sessionModels', 'sessionAdoption',
    'ledger', 'historyPages', 'databaseCompletions'] as const) {
    expect(bound[key]).toBe(modules[key])
  }
  expect(bound.catalogue).toBe(catalogue)
  expect(bound.now).toBe(now)
  expect(bound.newSessionId).toBe(nextId)
  expect(await bound.catalogue.recorded()).toEqual([])
  expect(recorded).toHaveBeenCalledOnce()
})

it('retains legacy dynamic write failures rather than copying their current flag', () => {
  let writesFail = false
  const cause = new Error('fixture write failed')
  let kept: KeptProfileExecution = { profiles: {} }
  const profileExecution = {
    owned: false,
    read: () => ({ readable: true as const, kept }),
    write: (next: KeptProfileExecution) => {
      if (writesFail) throw cause
      kept = next
    },
  }
  const deps = fixtureHostDeps({ ...input(), profileExecution })
  expect(deps.profileExecution).toBe(profileExecution)
  expect(deps.profileExecution!.owned).toBe(false)
  writesFail = true
  expect(() => deps.profileExecution!.write({ profiles: {} })).toThrow(cause)
  writesFail = false
  const next: KeptProfileExecution = { profiles: {} }
  deps.profileExecution!.write(next)
  expect(deps.profileExecution!.read()).toEqual({ readable: true, kept: next })
})

it('uses the supplied ID only for actual adoption on the same store', async () => {
  const deps = fixtureHostDeps(input())
  await deps.sessionAdoption.adoptDiscoveredSession({
    provider: 'claude', sessionId: 'provider-thread', cwd: folder,
    profileId: 'default', createdAt: 10, updatedAt: 20,
  }, { runningSessionIds: [], registered: [] })
  expect(nextId).toHaveBeenCalledOnce()
  expect(store.find('adopted')).toMatchObject({ provider: 'claude', adoptedAt: 100 })
  expect(now).toHaveBeenCalledOnce()
})

it('uses the supplied clock for work commands and observes later real store write failures', async () => {
  store.create({ id: 'one', provider: 'claude', profileId: 'fixture', cwd: folder, approvalMode: 'ask' })
  const deps = fixtureHostDeps(input())
  const piece = store.rootOf('one')!.piece
  const request = { owner: { conversation: 'one', minimumOrdinal: 0, state: 'stopped' as const },
    event: { type: 'work_retitled' as const, piece, title: 'A fixture title', by: 'giver' },
  }
  now.mockReturnValue(456)
  expect(await deps.work.recordOrdinaryWorkChange(request)).toMatchObject({ is: 'written', entry: { at: 456 } })
  const cause = new Error('later native write failed')
  vi.spyOn(store, 'append').mockImplementationOnce(() => { throw cause })
  expect(await deps.work.recordOrdinaryWorkChange(request)).toMatchObject({ is: 'failed', cause })
  expect(store.events('one')).toHaveLength(1)
})

it('shares one existing completion order across hosts using the same store', async () => {
  const first = fixtureHostDeps(input())
  const second = fixtureHostDeps(input())
  expect(first.databaseCompletions).toBe(second.databaseCompletions)
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  let entered!: () => void
  const started = new Promise<void>((resolve) => { entered = resolve })
  const order: string[] = []
  const firstWrite = first.databaseCompletions.accept(async () => {
    order.push('first'); entered(); await held
  }, () => { order.push('ack'); return undefined })
  const secondWrite = second.databaseCompletions.accept(async () => { order.push('second') }, () => undefined)
  try {
    await started
    expect(order).toEqual(['first'])
  } finally {
    release()
    await Promise.all([firstWrite, secondWrite])
  }
  expect(order).toEqual(['first', 'ack', 'second'])
})

it('keeps a supplied completion order for later bindings and refuses two orders for one writer', () => {
  const databaseCompletions = createDatabaseCompletionOrder()
  expect(fixtureHostDeps({ ...input(), databaseCompletions }).databaseCompletions).toBe(databaseCompletions)
  expect(fixtureHostDeps(input()).databaseCompletions).toBe(databaseCompletions)
  expect(() => fixtureHostDeps({ ...input(), databaseCompletions: createDatabaseCompletionOrder() }))
    .toThrow('fixture hosts using the same store must share the database completion order')
})
