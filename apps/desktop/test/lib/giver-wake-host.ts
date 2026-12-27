import { afterEach, beforeEach } from 'vitest'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import type { AppDatabase } from '../../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../../src/main/db/session-store'
import { RuntimeHost } from '../helpers/giver-notice-host'
import { ProviderDouble, anOpenGate, type ResumeGate } from './provider-double'
import {
  closeHostFixtureFailFast,
  fixtureDatabase,
  fixtureFolder,
  numberedFixtureHostPaths,
  RecordingSink,
} from './host-fixture'
import { theFirstFreeName } from './the-first-free-name'

/**
 * The giver-wake suites' scratch host, made fresh for each test: a database and a root folder, a
 * clock from `startAt`, a provider double behind an open resume gate, and every host `buildHost`
 * made closed after the test, then the database, then both folders. `buildHost` over a new store
 * keeps the provider state, so a relaunch is a new host over the same database.
 */
export function giverWakeHost(prefix: string, startAt: number) {
  let clock = startAt
  const tick = (): number => clock++
  const scratch = {
    tick,
    userData: '',
    root: '',
    db: undefined as unknown as AppDatabase,
    store: undefined as unknown as SessionStore,
    host: undefined as unknown as RuntimeHost,
    hosts: [] as RuntimeHost[],
    handles: [] as FakeSessionHandle[],
    issued: undefined as unknown as FakeProviderSessions,
    window: undefined as unknown as RecordingSink,
    gate: undefined as unknown as ResumeGate,
    buildHost,
  }
  function buildHost(over: SessionStore = scratch.store): RuntimeHost {
    const built = new RuntimeHost({
      store: over,
      ...numberedFixtureHostPaths(() => scratch.userData, tick),
      createRuntime: (provider: Provider) =>
        new ProviderDouble(provider, scratch.handles, scratch.issued, scratch.gate),
    })
    scratch.hosts.push(built)
    return built
  }

  beforeEach(() => {
    scratch.userData = fixtureFolder(prefix)
    scratch.root = fixtureFolder(`${prefix}root-`)
    scratch.db = fixtureDatabase(scratch.userData)
    clock = startAt
    scratch.store = createSessionStore(scratch.db, tick, undefined, theFirstFreeName)
    scratch.hosts = []
    scratch.handles = []
    scratch.issued = new FakeProviderSessions()
    scratch.gate = anOpenGate()
    scratch.host = scratch.buildHost()
    scratch.window = new RecordingSink('webContents:1')
  })

  afterEach(() =>
    closeHostFixtureFailFast(scratch.hosts, scratch.db, scratch.userData, scratch.root),
  )

  return scratch
}
