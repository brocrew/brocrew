import { afterEach, beforeEach, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AuthUnavailableError } from '@brobot2/runtime'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { resolveProviderConnection } from '../../src/main/connections/records'
import { openDatabase, type AppDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { createSessionStore } from '../../src/main/db/session-store'
import {
  readProfileExecution,
  writeProfileExecution,
  type KeptProfileExecution,
} from '../../src/main/profile-execution-file'
import type { ProviderAuthOps } from '../../src/main/connections/homes'
import type { ApiKeys } from '../../src/main/connections/secrets'
import {
  RuntimeHost,
  type RuntimeEventSink,
  type TestHostDeps as RuntimeHostDeps,
} from './test-host'
import { neutralHostDeps } from '../lib/host-fixture'
import { withADoor } from './a-door'
import type { DoorPieces } from './a-door'
import { theFirstFreeName } from '../lib/the-first-free-name'

export let db: AppDatabase
export const saved = new Set<Provider>()
export const signedOut = new Set<Provider>()
export let dir: string
export let host: RuntimeHost
/** Session ids stay distinct across the hosts one case opens over its database. */
let sessionNumber = 0
export const sink: RuntimeEventSink = {
  ownerId: 'fictional-window',
  aPersonIsBehindIt: true,
  alive: true,
  send: () => {},
  sendLiveness: () => {},
}

/** A fresh database, folder and key state for each case; the last host is closed after it. */
export function useConnectionWorld(): void {
  beforeEach(() => {
    saved.clear()
    signedOut.clear()
    sessionNumber = 0
    dir = mkdtempSync(join(tmpdir(), 'brocrew-connections-'))
    db = openDatabase(':memory:')
    applyMigrations(
      db,
      join(dirname(fileURLToPath(import.meta.url)), '../../src/main/db/migrations'),
    )
  })
  afterEach(async () => {
    await host?.closeAll()
    vi.restoreAllMocks()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
}

export function fixture(
  apiKeys?: ApiKeys,
  auth: Partial<Pick<RuntimeHostDeps, 'providersMoved'>> &
    Pick<DoorPieces, 'askTheProvider' | 'providerAuth'> = {},
  namedConnections = true,
) {
  const store = createSessionStore(db, Date.now, undefined, theFirstFreeName)
  const sessions = new FakeProviderSessions()
  const state: {
    revision: number
    revisionOf?: (provider: Provider) => number
  } = { revision: 0 }
  const rawRuntimes: FakeRuntime[] = []
  const prepare = vi.fn<(provider: Provider, profile: string) => string | Promise<string>>(
    (provider, profile) => {
      const home = join(dir, profile, provider)
      mkdirSync(home, { recursive: true })
      return home
    },
  )
  const resolve = (provider: Provider, id?: string | null) =>
    resolveProviderConnection(db, {
      provider,
      connectionId: id,
      keySaved: saved.has(provider),
      addedKeySaved: (connectionId) => apiKeys?.status(provider, connectionId).set === true,
      signInHeld: () => !signedOut.has(provider),
    })
  const connectionFor = vi.fn(resolve)
  const create = vi.fn((provider: Provider) => {
    const runtime = new FakeRuntime(provider, { sessions })
    vi.spyOn(runtime, 'start')
    vi.spyOn(runtime, 'resume')
    vi.spyOn(runtime, 'listModels')
    rawRuntimes.push(runtime)
    return runtime
  })
  const deps = {
    store,
    profileExecution: {
      read: () => readProfileExecution(db),
      write: (kept: KeptProfileExecution) => writeProfileExecution(db, kept),
      owned: true,
    },
    ...(apiKeys === undefined ? {} : { apiKeys }),
    ...auth,
    ...neutralHostDeps(() => dir),
    createRuntime: create,
    prepareProviderHome: prepare,
    providerHomePath: (provider: Provider, profile: string) => join(dir, profile, provider),
    resolveCwd: () => dir,
    newSessionId: () => `fictional-session-${++sessionNumber}`,
    readProviderConfig: (_provider: Provider, home: string) => ({
      home,
      homeEnv: 'CLAUDE_CONFIG_DIR',
      model: 'fictional-small',
      authNote: null,
      files: [],
    }),
  }
  if (namedConnections) Reflect.set(deps, 'connectionFor', connectionFor)
  const revision = vi.fn((provider: Provider) => state.revisionOf?.(provider) ?? state.revision)
  Reflect.set(deps, 'connectionRevision', revision)
  const prepared = vi.fn<NonNullable<DoorPieces['prepareProviderLaunch']>>(
    async (provider: Provider, profile: string, connection) => {
      if (
        connection?.authMethod === 'api-key' &&
        !saved.has(provider) &&
        apiKeys?.status(provider, connection.id).set !== true
      )
        throw new AuthUnavailableError(provider, 'The selected API key is unavailable')
      return { home: await prepare(provider, profile), runtime: create(provider) }
    },
  )
  Reflect.set(deps, 'prepareProviderLaunch', prepared)
  const built = withADoor(deps)
  host = new RuntimeHost(built)
  return {
    door: built.door!,
    store,
    prepare,
    create,
    connectionFor,
    revision,
    state,
    deps,
    rawRuntimes,
    prepared,
  }
}

export function authOperations(
  check: ProviderAuthOps['check'],
  probe: NonNullable<ProviderAuthOps['probe']> = check,
): ProviderAuthOps {
  return {
    check,
    probe,
    credentialHome: (provider, profile) => join(dir, profile, provider),
    reprovision: () => {
      throw new Error('Unexpected credential copy')
    },
    signIn: async () => {
      throw new Error('Unexpected sign-in')
    },
  }
}
