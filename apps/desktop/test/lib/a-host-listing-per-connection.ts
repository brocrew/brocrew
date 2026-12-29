import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Provider } from '@brobot2/shared'
import { type ModelChoice, type ProviderRuntimeContext } from '@brobot2/runtime'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { ApiKeys } from '../../src/main/connections/secrets'
import { type AppDatabase, openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../../src/main/db/session-store'
import { RuntimeHost } from '../../src/main/runtime/runtime-host'
import { withADoor, type DoorPieces } from '../helpers/a-door'
import { neutralHostDeps, syntheticProviderHome, fixtureLaunches } from './host-fixture'
import { theFirstFreeName } from './the-first-free-name'

const here = dirname(fileURLToPath(import.meta.url))

/** Counted across hosts, so one that starts after a restart never reuses a recorded id. */
let sessionsStarted = 0

/** A scratch folder holding a migrated database and the store over it. */
export function openAScratchStore(prefix: string) {
  const userData = mkdtempSync(join(tmpdir(), prefix))
  const db = openDatabase(join(userData, 'brobot2.sqlite'))
  applyMigrations(db, join(here, '../../src/main/db/migrations'))
  return { userData, db, store: createSessionStore(db, Date.now, undefined, theFirstFreeName) }
}

/** The database a scratch store holds, opened again as after a quit and a start. */
export function reopenAScratchStore(userData: string, closed: AppDatabase) {
  closed.close()
  const db = openDatabase(join(userData, 'brobot2.sqlite'))
  return { db, store: createSessionStore(db, Date.now, undefined, theFirstFreeName) }
}

export function removeAScratchStore(userData: string, db: AppDatabase): void {
  db.close()
  rmSync(userData, { recursive: true, force: true })
}

/** The window a person is behind. */
export const aPersonsWindow = {
  ownerId: 'webContents:1',
  aPersonIsBehindIt: true,
  alive: true,
  send: () => {},
  sendLiveness: () => {},
} as never

/** One listed model, offering one effort. */
export const aModelRow = (id: string, effort = 'low'): ModelChoice => ({
  id,
  label: id,
  isDefault: true,
  efforts: [{ id: effort, label: effort }],
  defaultEffort: effort,
})

/** A runtime whose list holds one model, or refuses to list. */
class Listing extends FakeRuntime {
  constructor(
    provider: Provider,
    private readonly model: string,
    private readonly refuses = false,
  ) {
    super(provider)
  }
  override async listModels(context: ProviderRuntimeContext): Promise<ModelChoice[]> {
    await super.listModels(context)
    if (this.refuses) throw new Error('fictional refusal')
    return [aModelRow(this.model)]
  }
}

/**
 * A host over `store` whose subscription lists `on-the-plan` and whose key lists `on-the-key`, with
 * the keys kept in `userData`.
 */
export async function aHostListingPerConnection(
  store: SessionStore,
  userData: string,
  connections: Pick<DoorPieces, 'connectionFor' | 'listConnections'>,
  keyListFails = false,
): Promise<RuntimeHost> {
  const keys = await ApiKeys.open(userData, () => 1)
  const home = syntheticProviderHome(() => userData)
  return new RuntimeHost(
    withADoor({
      store,
      apiKeys: keys,
      ...neutralHostDeps(() => userData),
      createRuntime: (p: Provider) => new Listing(p, 'on-the-plan'),
      prepareProviderHome: home,
      ...fixtureLaunches(() => userData),
      newSessionId: () => `fictional-session-${++sessionsStarted}`,
      prepareProviderLaunch: async (p, profile, connection) => ({
        home: await home(p, profile),
        runtime:
          connection?.authMethod === 'api-key'
            ? new Listing(p, 'on-the-key', keyListFails)
            : new Listing(p, 'on-the-plan'),
      }),
      ...connections,
    }),
  )
}
