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
import { ApiKeys } from '../src/main/runtime/api-keys'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { fixtureProviderConfig, neutralHostDeps, syntheticProviderHome } from './lib/host-fixture'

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
    host = new RuntimeHost({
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
      providerHomePath: (provider: Provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
      newSessionId: () => 'fictional-session',
      readProviderConfig: fixtureProviderConfig,
    })
  })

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
      expect(await ids(provider)).toEqual(['fern-plan'])
      expect(await host.setApiKey(provider, 'fictional-key-not-real')).not.toHaveProperty('refused')
      expect(await ids(provider)).toEqual(['fern-metered'])
      await host.removeApiKey(provider)
      expect(await ids(provider)).toEqual(['fern-plan'])
      expect(reads).toBe(3)
    },
  )
})
