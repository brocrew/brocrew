import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { composeSqliteHostDatabase } from '../src/main/database/sqlite/host-composition'
import { createSessionStore } from '../src/main/db/session-store'
import { RuntimeHost, type RuntimeEventSink } from '../src/main/runtime/runtime-host'
import { neutralHostDeps, fixtureProviderConfig } from './lib/host-fixture'

let database: AppDatabase
let root: string
let host: RuntimeHost
const sink: RuntimeEventSink = {
  ownerId: 'fictional-window',
  aPersonIsBehindIt: true,
  alive: true,
  send: () => {},
  sendLiveness: () => {},
}
const selected: ProviderConnection = {
  id: 'claude:sign-in',
  provider: 'claude',
  name: 'Subscription',
  authMethod: 'sign-in',
  credentialSource: 'provider-sign-in',
  baseUrl: null,
  enabled: true,
  contractVersion: 1,
}
afterEach(async () => {
  await host?.closeAll()
  if (database?.open) database.close()
  if (root) rmSync(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})
async function fixture() {
  root = mkdtempSync(join(tmpdir(), 'brocrew-d4-connection-'))
  database = openDatabase(':memory:')
  applyMigrations(database, join(__dirname, '../src/main/db/migrations'))
  const store = createSessionStore(database)
  const newSessionId = () => 'fictional-session'
  const hostDatabase = await composeSqliteHostDatabase(
    database,
    store,
    root,
    Date.now,
    {
      startEventRetention() {
        throw new Error('this database-d4-connection-await fixture does not start retention')
      },
      drainReaders: () => host.closeAll(),
    },
    newSessionId,
  )
  const sessions = new FakeProviderSessions()
  const prepare = vi.fn(async () => root)
  const create = vi.fn((provider: Provider) => new FakeRuntime(provider, { sessions }))
  const connectionFor = vi.fn(async () => selected)
  const deps = {
    ...neutralHostDeps(() => root),
    ...hostDatabase,
    store,
    databaseCompletions: hostDatabase.completions,
    prepareProviderHome: prepare,
    createRuntime: create,
    providerHomePath: () => root,
    listProfiles: () => ['fern'],
    resolveCwd: () => root,
    newSessionId,
    readProviderConfig: fixtureProviderConfig,
  }
  Reflect.set(deps, 'connectionFor', connectionFor)
  host = await RuntimeHost.create(deps)
  return { store, prepare, create, connectionFor }
}

for (const opening of ['fresh', 'resume', 'legacy resume', 'models'] as const) {
  it(`${opening}: holds home/provider effects until connection selection resolves`, async () => {
    const f = await fixture()
    let sessionId: string | undefined
    if (opening === 'resume' || opening === 'legacy resume') {
      sessionId = (await host.createSession({ provider: 'claude', profileId: 'fern' }, sink))
        .sessionId
      await host.close(sessionId, sink)
      if (opening === 'legacy resume')
        database
          .prepare('UPDATE provider_session SET connection_id = NULL WHERE id = ?')
          .run(sessionId)
    }
    f.prepare.mockClear()
    f.create.mockClear()
    f.connectionFor.mockClear()
    let entered!: () => void
    let finish!: (value: ProviderConnection) => void
    const called = new Promise<void>((resolve) => {
      entered = resolve
    })
    const lookup = new Promise<ProviderConnection>((resolve) => {
      finish = resolve
    })
    f.connectionFor.mockImplementation(() => {
      entered()
      return lookup
    })
    const pending =
      opening === 'models'
        ? host.providerModels('fern', 'claude')
        : sessionId === undefined
          ? host.createSession({ provider: 'claude', profileId: 'fern' }, sink)
          : host.resumeSession(sessionId, sink)
    await called
    try {
      expect(f.prepare).not.toHaveBeenCalled()
      expect(f.create).not.toHaveBeenCalled()
    } finally {
      finish(selected)
    }
    await pending
    expect(f.prepare).toHaveBeenCalled()
    expect(f.create).toHaveBeenCalled()
    expect(f.connectionFor).toHaveBeenCalledOnce()
    if (opening === 'fresh')
      expect(f.store.connectionOf('fictional-session')).toBe('claude:sign-in')
    if (sessionId !== undefined)
      expect(f.connectionFor).toHaveBeenCalledWith(
        'claude',
        opening === 'legacy resume' ? null : 'claude:sign-in',
      )
  })

  it(`${opening}: rejected connection lookup starts no home/provider work`, async () => {
    const f = await fixture()
    let sessionId: string | undefined
    if (opening === 'resume' || opening === 'legacy resume') {
      sessionId = (await host.createSession({ provider: 'claude', profileId: 'fern' }, sink))
        .sessionId
      await host.close(sessionId, sink)
      if (opening === 'legacy resume')
        database
          .prepare('UPDATE provider_session SET connection_id = NULL WHERE id = ?')
          .run(sessionId)
    }
    f.prepare.mockClear()
    f.create.mockClear()
    const failure = new Error('fictional connection unavailable')
    f.connectionFor.mockRejectedValueOnce(failure)
    if (opening === 'models') {
      expect(await host.providerModels('fern', 'claude')).toMatchObject({
        ok: false,
        reason: 'refused',
      })
    } else {
      const pending =
        sessionId === undefined
          ? host.createSession({ provider: 'claude', profileId: 'fern' }, sink)
          : host.resumeSession(sessionId, sink)
      await expect(pending).rejects.toBe(failure)
    }
    expect(f.prepare).not.toHaveBeenCalled()
    expect(f.create).not.toHaveBeenCalled()
    if (opening === 'fresh')
      expect(database.prepare('SELECT id FROM provider_session').all()).toEqual([])
  })
}

it('models: shutdown joins an admitted connection lookup and starts no home or provider after close', async () => {
  const f = await fixture()
  let entered!: () => void
  let finish!: (value: ProviderConnection) => void
  const called = new Promise<void>((resolve) => {
    entered = resolve
  })
  const lookup = new Promise<ProviderConnection>((resolve) => {
    finish = resolve
  })
  f.connectionFor.mockImplementation(() => {
    entered()
    return lookup
  })
  const pending = host.providerModels('fern', 'claude')
  await called
  let closed = false
  const closing = host.closeAll().then(() => {
    closed = true
  })
  try {
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(closed).toBe(false)
    expect(f.prepare).not.toHaveBeenCalled()
    expect(f.create).not.toHaveBeenCalled()
  } finally {
    finish(selected)
    await closing
  }
  expect(await pending).toMatchObject({ ok: false, reason: 'closing' })
  expect(f.prepare).not.toHaveBeenCalled()
  expect(f.create).not.toHaveBeenCalled()
})
