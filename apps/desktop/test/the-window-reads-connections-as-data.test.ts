import { afterEach, expect, it } from 'vitest'
import { createConnections, registeredKinds } from '../src/main/connections'
import { homePathsForProvider } from '../src/main/connections/homes'
import { addProviderConnection } from '../src/main/connections/records'
import { ApiKeys } from '../src/main/connections/secrets'
import { executeRuntimeCommand, runtimeCommandSchema } from '../src/main/runtime/ipc'
import { RuntimeHost } from './helpers/test-host'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { aDoor } from './helpers/a-door'
import { fixtureLaunches, neutralHostDeps, syntheticProviderHome } from './lib/host-fixture'

/** Card 994: a screen draws a connection from its kind as data, read through the door. */
let world: AServiceWorld
let host: RuntimeHost
afterEach(async () => {
  await host?.closeAll()
  await world?.cleanUp()
})

async function fixture() {
  world = aServiceWorld()
  const apiKeys = await ApiKeys.open(world.folder)
  const face = createConnections({
    db: world.db,
    apiKeys,
    // A platform with no Keychain: whether a login is here is a file's presence.
    kinds: registeredKinds({
      claude: { platform: 'linux' },
      codex: { paths: homePathsForProvider(world.folder, 'codex') },
    }),
    folderOf: (provider) => world.folder + provider,
    makeFolder: async (provider) => world.folder + provider,
    defaultProfile: 'brobot',
  })
  host = new RuntimeHost({
    ...neutralHostDeps(() => world.folder),
    ...fixtureLaunches(() => world.folder),
    store: world.store,
    newSessionId: () => 'fictional-window-read',
    prepareProviderHome: syntheticProviderHome(() => world.folder),
    door: aDoor(() => world.folder, [], { connections: face }),
  })
  const run = (command: Record<string, unknown>) =>
    executeRuntimeCommand(host, world.window, runtimeCommandSchema.parse(command))
  return { apiKeys, run }
}

it('answers a provider’s kinds with their fields and sign-in', async () => {
  const f = await fixture()

  expect(await f.run({ kind: 'connectionKinds', provider: 'codex' })).toEqual([
    {
      id: 'codex-subscription',
      label: 'Subscription',
      fields: [],
      signIn: true,
      connectionId: 'codex:sign-in',
    },
    {
      id: 'codex-api-key',
      label: 'API key',
      fields: [{ name: 'key', label: 'API key', secret: true }],
      signIn: false,
      connectionId: 'codex:api-key',
    },
  ])
})

it('lists a connection once it is set up, by its kind and never its key', async () => {
  const f = await fixture()
  const before = await f.run({ kind: 'connectionViews', provider: 'codex' })

  await f.apiKeys.set('codex', 'sk-test-harbour') // gitleaks:allow — a made-up key
  const after = await f.run({ kind: 'connectionViews', provider: 'codex' })

  expect(before).toEqual([])
  expect(after).toMatchObject([{ id: 'codex:api-key', kind: 'codex-api-key' }])
  expect(JSON.stringify(after)).not.toContain('sk-test-harbour')
})

it('still lists an added connection that has lost its key, so it can be re-keyed or removed', async () => {
  const f = await fixture()
  const added = addProviderConnection(world.db, { provider: 'codex', name: 'Fictional harbour' })

  expect(await f.run({ kind: 'connectionViews', provider: 'codex' })).toMatchObject([
    { id: added.id, status: { state: 'absent', reason: 'No key is saved.' } },
  ])
})
