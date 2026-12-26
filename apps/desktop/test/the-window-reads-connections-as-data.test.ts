import { afterEach, expect, it } from 'vitest'
import { createConnections, registeredKinds } from '../src/main/connections'
import { homePathsForProvider } from '../src/main/connections/homes'
import { KeyRefusals, type KeyAnswer } from '../src/main/connections/key-refusals'
import { addProviderConnection } from '../src/main/connections/records'
import { ownStandingOf } from '../src/main/connections/saved-key-standing'
import { ApiKeys } from '../src/main/connections/secrets'
import type { ConnectionKindView, ConnectionView } from '../src/shared/connection-views'
import type { ApiKeyStatus } from '../src/shared/runtime-ipc'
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
      actions: ['check', 'sign-in', 'rename'],
      attention: { absent: 'Needs sign-in', stale: 'Needs sign-in' },
    },
    {
      id: 'codex-api-key',
      label: 'API key',
      fields: [{ name: 'key', label: 'API key', secret: true }],
      signIn: false,
      connectionId: 'codex:api-key',
      actions: ['check', 'replace-key', 'rename', 'remove'],
      attention: { absent: 'API key needs attention', stale: 'Key refused' },
    },
    {
      id: 'codex-server',
      label: 'Remote server',
      fields: [
        {
          name: 'host',
          label: 'Linux server',
          secret: false,
          placeholder: 'build-box or you@host',
        },
      ],
      note: 'Agents remember separately on each server. First run `ssh <server>` once in Terminal.',
      help: { label: 'Help', url: 'https://brocrew.app/help/remote-server' },
      signIn: false,
      actions: ['check', 'rename', 'remove'],
      attention: { absent: 'Needs attention', stale: 'Needs attention' },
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

it('says of each listed connection what it offers, through its kind', async () => {
  const f = await fixture()
  await f.apiKeys.set('codex', 'sk-test-harbour') // gitleaks:allow — a made-up key
  const added = addProviderConnection(world.db, { provider: 'codex', name: 'Fictional harbour' })
  const kinds = (await f.run({
    kind: 'connectionKinds',
    provider: 'codex',
  })) as readonly ConnectionKindView[]
  const rows = (await f.run({
    kind: 'connectionViews',
    provider: 'codex',
  })) as readonly ConnectionView[]

  expect(rows.map((row) => [row.id, kinds.find((kind) => kind.id === row.kind)?.actions])).toEqual([
    ['codex:api-key', ['check', 'replace-key', 'rename', 'remove']],
    [added.id, ['check', 'replace-key', 'rename', 'remove']],
  ])
})

// The words the Providers page shows today for a saved key: the host's own reading of it, said in
// its kind's words, gives each of them.
it.each<[string, Partial<ApiKeyStatus>, KeyAnswer | null, string]>([
  ['no key', { set: false, inUse: false, setAt: null }, null, 'API key needs attention'],
  ['a key the provider refused', {}, 'rejected', 'Key refused'],
  ['a key whose account cannot pay', {}, 'unpaid', 'API key needs attention'],
  ['a key that cannot be read', { inUse: false }, null, 'API key needs attention'],
])('says %s in the words the page shows', async (_what, saved, answer, words) => {
  const f = await fixture()
  const kinds = (await f.run({
    kind: 'connectionKinds',
    provider: 'codex',
  })) as readonly ConnectionKindView[]
  const refusals = new KeyRefusals()
  if (answer !== null) refusals.note('codex:api-key', 1, answer, 2)
  const standing = await ownStandingOf(
    { id: 'codex:api-key', provider: 'codex', authMethod: 'api-key' },
    { status: () => ({ provider: 'codex', set: true, inUse: true, setAt: 1, ...saved }) },
    refusals,
  )

  const state = standing!.auth.state
  expect(state === 'absent' || state === 'stale').toBe(true)
  expect(
    kinds.find((kind) => kind.id === 'codex-api-key')?.attention[state as 'absent' | 'stale'],
  ).toBe(words)
})
