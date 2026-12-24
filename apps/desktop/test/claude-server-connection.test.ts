import { afterEach, expect, it, vi } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { ProviderAccesses } from '../src/main/connections/access'
import {
  createConnections,
  listProviderConnections,
  resolveProviderConnection,
} from '../src/main/connections'
import { registeredKinds } from '../src/main/connections/kinds'
import { ApiKeys } from '../src/main/connections/secrets'
import type { ServerLink } from '../src/main/connections/server-link'
import { doorOverModules } from '../src/main/providers'
import { aServiceWorld } from './helpers/a-service-world'

const worlds: ReturnType<typeof aServiceWorld>[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.cleanUp()
})

it('adds, checks and launches a Claude server without using the Mac login or saved key', async () => {
  const world = aServiceWorld()
  worlds.push(world)
  const apiKeys = await ApiKeys.open(world.folder)
  await apiKeys.set('claude', 'sk-fictional-mac-key')
  const kinds = registeredKinds({ claude: {}, codex: { paths: {} as never } })
  const face = createConnections({
    db: world.db,
    apiKeys,
    // Both Mac logins exist; listing them must not read the real computer's login.
    kinds: kinds.map((one) => ({ ...one, held: () => true })),
  })
  const macLogin = { state: 'usable', login: 'fictional-mac-login', expiresAt: null } as const
  const checkLogin = vi.fn(async () => macLogin)
  const prepareLaunch = vi.fn(async () => {
    throw new Error('A server must not prepare a Mac login or key')
  })
  const access = Object.fromEntries(
    (['claude', 'codex', 'opencode'] as const).map((provider) => [
      provider,
      {
        auth: { signInHeld: () => true, check: checkLogin },
        prepareLaunch,
        connections: {
          list: () => listProviderConnections(world.db, provider),
          resolve: (connectionId?: string | null) =>
            resolveProviderConnection(world.db, {
              provider,
              connectionId,
              keySaved: true,
              signInHeld: () => true,
            }),
        },
      },
    ]),
  ) as unknown as ProviderAccesses
  const runtime = new FakeRuntime('claude')
  const link: ServerLink = {
    check: vi.fn(async () => ({ state: 'ready' as const, reason: 'Claude is installed.' })),
    models: vi.fn(async () => [{ id: 'server-model', label: 'Server model' }]),
    runtime: vi.fn(() => runtime),
  }
  const door = doorOverModules(access, face, () => undefined, face.revision, apiKeys, link)
  const added = door.connections.addServer({
    provider: 'claude',
    name: 'Build box',
    host: ' build-box ',
  })
  expect(added).toMatchObject({ provider: 'claude', kind: 'claude-server', host: 'build-box' })
  expect(door.connections.list('claude')).toContainEqual(added)
  expect(door.connections.kinds('claude').find((one) => one.id === 'claude-server')).toMatchObject({
    label: 'Remote server',
    signIn: false,
    actions: ['check', 'rename', 'remove'],
  })
  expect(door.reachedByTheProgramLogin('claude').has(added.id)).toBe(false)
  expect(await door.ownStanding(added.id)).toMatchObject({
    offered: true,
    auth: { state: 'usable' },
  })
  const launched = await door.launch(added.id, 'fictional-profile')
  expect(launched.folder).toBe('')
  expect(launched).not.toHaveProperty('startsOn')
  expect(await launched.runtime.listModels({ providerHome: '' } as never)).toEqual([
    { id: 'server-model', label: 'Server model' },
  ])
  const target = { provider: 'claude', connection: added.id, host: 'build-box' }
  expect(link.check).toHaveBeenCalledExactlyOnceWith(target, expect.any(AbortSignal))
  expect(link.models).toHaveBeenCalledExactlyOnceWith(target, undefined)
  // Asking for models opens no lasting connection: a server still to be set up can't hold one.
  expect(link.runtime).not.toHaveBeenCalled()
  expect(checkLogin).not.toHaveBeenCalled()
  expect(prepareLaunch).not.toHaveBeenCalled()
  expect(await apiKeys.read('claude')).toBe('sk-fictional-mac-key')
})
