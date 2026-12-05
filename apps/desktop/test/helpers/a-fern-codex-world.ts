import { afterEach, vi } from 'vitest'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import {
  listProviderConnections,
  removedProviderConnection,
  resolveProviderConnection,
} from '../../src/main/connections/records'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import { fixtureProviderConfig, neutralHostDeps, syntheticProviderHome } from '../lib/host-fixture'
import { aServiceWorld, type AServiceWorld } from './a-service-world'

/** Close each case's host, then its world. */
export function closeAfterEach(
  opened: () => { readonly host?: RuntimeHost; readonly world?: AServiceWorld },
): void {
  afterEach(async () => {
    const { host, world } = opened()
    await host?.closeAll()
    await world?.cleanUp()
    vi.restoreAllMocks()
  })
}

/** A world with one Codex agent, and the host dependencies its connection cases share. */
export function aFernCodexWorld(keySaved: boolean) {
  const world = aServiceWorld()
  world.anAgent('fern', 'normal', 'codex')
  const native = new FakeProviderSessions()
  const homeOf = syntheticProviderHome(() => world.folder)
  const deps = {
    ...neutralHostDeps(() => world.folder),
    store: world.store,
    createRuntime: (provider: Provider) => new FakeRuntime(provider, { sessions: native }),
    prepareProviderHome: homeOf,
    providerHomePath: homeOf,
    connectionFor: (provider: Provider, connectionId?: string | null) =>
      resolveProviderConnection(world.db, { provider, connectionId, keySaved }),
    removedConnection: (provider: Provider, connectionId: string) =>
      removedProviderConnection(world.db, provider, connectionId),
    listConnections: () => listProviderConnections(world.db, 'codex'),
    listProfiles: () => ['brobot', 'fern'],
    resolveCwd: () => world.folder,
    readProviderConfig: fixtureProviderConfig,
  }
  return { world, native, homeOf, deps }
}
