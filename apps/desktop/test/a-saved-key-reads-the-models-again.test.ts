import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { type ModelChoice, type ProviderRuntimeContext } from '@brobot2/runtime'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { ApiKeys } from '../src/main/connections/secrets'
import { RuntimeHost } from './helpers/test-host'
import type { TestHostDeps as RuntimeHostDeps } from './helpers/test-host'
import { DEFAULT_PROFILE_ID } from '../src/shared/runtime-ipc'
import { builtInConnection } from './lib/built-in-connections'
import { neutralHostDeps, syntheticProviderHome, fixtureLaunches } from './lib/host-fixture'
import { withADoor, type DoorPieces } from './helpers/a-door'

/**
 * The model list is read on the route a launch would run on: the saved API key when there is one,
 * else the sign-in. Saving or removing a key changes that route, so the list a window or a Save
 * reads afterwards must be the new route's answer, not the one read before the change.
 */
const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../src/main/db/migrations')

const ON_THE_SIGN_IN: ModelChoice[] = [{ id: 'fern-plan', label: 'Fern (plan)', isDefault: true }]
const ON_THE_KEY: ModelChoice[] = [{ id: 'fern-metered', label: 'Fern (metered)', isDefault: true }]

/** A provider whose list depends on the route: the saved key, else the sign-in. */
class RouteCatalogue extends FakeRuntime {
  constructor(
    provider: Provider,
    private readonly keySaved: () => boolean,
    private readonly asked: () => void,
  ) {
    super(provider)
  }
  override async listModels(context: ProviderRuntimeContext): Promise<ModelChoice[]> {
    await super.listModels(context)
    this.asked()
    return this.keySaved() ? ON_THE_KEY : ON_THE_SIGN_IN
  }
}

describe('a saved or removed API key and the model list', () => {
  let userData: string
  let db: AppDatabase
  let store: SessionStore
  let keys: ApiKeys
  let host: RuntimeHost
  let reads: number

  beforeEach(async () => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-key-models-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    store = createSessionStore(db)
    keys = await ApiKeys.open(userData, () => 1)
    reads = 0
    host = hostWith({})
  })

  const connectionOn = (provider: Provider, method: 'sign-in' | 'api-key', id?: string | null) => ({
    id: id ?? `${provider}:${method}`,
    provider,
    name: method,
    authMethod: method,
    credentialSource:
      method === 'api-key' ? ('provider-api-key' as const) : ('provider-sign-in' as const),
    baseUrl: null,
    enabled: true,
    contractVersion: 1 as const,
  })

  function hostWith(extra: Partial<RuntimeHostDeps> & DoorPieces): RuntimeHost {
    return new RuntimeHost(
      withADoor({
        store,
        apiKeys: keys,
        ...neutralHostDeps(() => userData),
        createRuntime: (provider: Provider) =>
          new RouteCatalogue(
            provider,
            () => keys.status(provider).set,
            () => reads++,
          ),
        prepareProviderHome: syntheticProviderHome(() => userData),
        ...fixtureLaunches(() => userData),
        newSessionId: () => 'fictional-session',
        ...extra,
      }),
    )
  }

  afterEach(async () => {
    await host.closeAll()
    db.close()
    rmSync(userData, { recursive: true, force: true })
  })

  const ids = async (provider: Provider): Promise<string[]> =>
    (await host.modelList(provider)).models.map((row) => row.id)

  it.each(['claude', 'codex'] as const)(
    'lists %s’s models on the key after a key is saved, and on the sign-in after it is removed',
    async (provider) => {
      // The door answers the key's connection while a key is saved, else the sign-in.
      await host.closeAll()
      host = hostWith({
        connectionFor: (which) =>
          connectionOn(which, keys.status(which).set ? 'api-key' : 'sign-in'),
      })
      expect(await ids(provider)).toEqual(['fern-plan'])
      expect(await host.setApiKey(provider, 'fictional-key-not-real')).not.toHaveProperty('refused')
      expect(await ids(provider)).toEqual(['fern-metered'])
      await host.removeApiKey(provider)
      expect(await ids(provider)).toEqual(['fern-plan'])
      // One read on each connection: a key change leaves the sign-in's list as it was read.
      expect(reads).toBe(2)
    },
  )

  it.each(['claude', 'codex'] as const)(
    'reads again only the %s connection that a key or a sign-in changed',
    async (provider) => {
      await host.closeAll()
      host = hostWith({
        connectionFor: builtInConnection,
      })
      const both = async (): Promise<number> => {
        for (const method of ['sign-in', 'api-key']) {
          await host.modelList(provider, DEFAULT_PROFILE_ID, `${provider}:${method}`)
        }
        return reads
      }
      expect(await both()).toBe(2)
      expect(await host.setApiKey(provider, 'fictional-key-not-real')).not.toHaveProperty('refused')
      expect(await both()).toBe(3)
      host.providerSetupCompleted(provider)
      expect(await both()).toBe(4)
      host.providerSetupCompleted(provider, 'install')
      expect(await both()).toBe(6)
    },
  )

  it.each(['claude', 'codex'] as const)(
    'reads only the %s sign-in’s models again after a sign-in finishes on it',
    async (provider) => {
      await host.closeAll()
      host = hostWith({
        connectionFor: (which, id) =>
          connectionOn(which, id === `${which}:sign-in` ? 'sign-in' : 'api-key', id),
        providerAuth: {
          credentialHome: (which: Provider) => join(userData, 'provider-homes', which),
          check: async () => ({ state: 'usable' as const }),
          signIn: async () => ({
            authUrl: 'https://example.invalid/login',
            completed: Promise.resolve({ success: true, state: { state: 'usable' as const } }),
            cancel: async () => {},
          }),
        } as unknown as RuntimeHostDeps['providerAuth'],
        openExternal: async () => {},
      })
      const both = async (): Promise<number> => {
        for (const id of [`${provider}:sign-in`, `${provider}:added`]) {
          await host.modelList(provider, DEFAULT_PROFILE_ID, id)
        }
        return reads
      }
      expect(await both()).toBe(2)
      await host.signInProvider(provider, DEFAULT_PROFILE_ID, `${provider}:sign-in`)
      expect(await both()).toBe(3)
    },
  )
})
