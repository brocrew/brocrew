import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import {
  addProviderConnection,
  listProviderConnections,
  removedProviderConnection,
  resolveProviderConnection,
} from '../src/main/connections/records'
import { ApiKeys } from '../src/main/connections/secrets'
import type { ProviderAccesses } from '../src/main/connections'
import { doorOverModules } from '../src/main/providers/index'
import { withAgentLaunch } from '../src/main/agent-launch'
import { RuntimeHost, type RuntimeEventSink } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { fixtureProviderConfig, neutralHostDeps, syntheticProviderHome } from './lib/host-fixture'
import { keysOver } from './helpers/a-door'

/**
 * Card 994: with the door the app builds and no runtime or folder on no connection, every start,
 * reopen and model read goes through a launch on one connection.
 */
let world: AServiceWorld
let host: RuntimeHost
afterEach(async () => {
  await host?.closeAll()
  await world?.cleanUp()
})

const sink: RuntimeEventSink = {
  ownerId: 'fictional-window',
  aPersonIsBehindIt: true,
  alive: true,
  send: () => {},
  sendLiveness: () => {},
}

/** With `keys`, this computer holds no sign-in, and an unasked choice reads them for a saved one. */
function fixture(keys?: ApiKeys, signInHeld = false) {
  world = aServiceWorld()
  const native = new FakeProviderSessions()
  const homeOf = syntheticProviderHome(() => world.folder)
  const launched: string[] = []
  const renewed: Provider[] = []
  const checked = vi.fn<(connectionId: string) => void>()
  const bound = (provider: Provider) => ({
    auth: {
      credentialHome: (profileId: string) => homeOf(provider, profileId),
      check: async (_profileId: string, _signal: AbortSignal, connection: ProviderConnection) => {
        checked(connection.id)
        return { state: 'usable' as const, login: 'account' as const, expiresAt: null }
      },
      renewal: {
        launchLabel: 'Fictional renewal',
        renew: async () => {
          renewed.push(provider)
          return 'renewed' as const
        },
        renewRejected: async () => 'renewed' as const,
        rejectedTurnContinuation: 'Go on.',
        prepare: async (prepare: () => string | Promise<string>, renew: () => Promise<unknown>) => {
          await renew()
          return { home: await prepare(), loginRenewed: true }
        },
      },
    },
    connections: {
      list: () => listProviderConnections(world.db, provider),
      resolve: (connectionId?: string | null) =>
        resolveProviderConnection(world.db, {
          provider,
          connectionId,
          keySaved: keys?.status(provider).set === true,
          ...(keys ? { signInHeld: () => signInHeld } : {}),
        }),
    },
    prepareLaunch: async (profileId: string, connection: ProviderConnection) => {
      launched.push(connection.id)
      return {
        home: homeOf(provider, profileId),
        runtime: new FakeRuntime(provider, { sessions: native }),
      }
    },
  })
  const modules = { claude: bound('claude'), codex: bound('codex') } as unknown as ProviderAccesses
  let serial = 0
  const door = doorOverModules(
    modules,
    {
      list: (only) =>
        (only === undefined ? (['claude', 'codex'] as const) : [only])
          .flatMap((p) => listProviderConnections(world.db, p))
          .map(({ id, provider, name }) => ({
            id,
            provider,
            name,
            kind: 'fictional',
            status: { state: 'unknown', reason: 'Not checked yet.' },
          })),
      kinds: () => [],
      update: () => Promise.reject(new Error('This test renames nothing')),
      remove: () => Promise.reject(new Error('This test removes nothing')),
      addServer: () => {
        throw new Error('This test adds no server')
      },
      keys: keysOver(
        () => (['claude', 'codex'] as const).flatMap((p) => listProviderConnections(world.db, p)),
        { apiKeys: { status: (provider, id) => keys!.status(provider, id) } },
      ),
    },
    (provider, connectionId) => removedProviderConnection(world.db, provider, connectionId),
    (_provider, connectionId) => connectionId.length,
    { status: (provider, connectionId) => keys!.status(provider, connectionId) },
  )
  host = new RuntimeHost({
    ...neutralHostDeps(() => world.folder),
    store: world.store,
    door: withAgentLaunch(door, {
      resolveCwd: () => world.folder,
      readProviderConfig: fixtureProviderConfig,
    }),
    providerHomePath: homeOf,
    listProfiles: () => ['brobot', 'fern'],
    readProviderConfig: fixtureProviderConfig,
    newSessionId: () => `fictional-through-the-door-${++serial}`,
  })
  return { launched, renewed, checked, door, modules }
}

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: a named built-in connection is used at start and reopen`, async () => {
    const f = fixture()

    const { sessionId } = await host.createSession(
      {
        provider,
        profileId: 'fern',
        connectionId: `${provider}:sign-in`,
        model: `fake-${provider}-a`,
        reasoningEffort: 'medium',
      },
      sink,
    )
    expect(f.launched.at(-1)).toBe(`${provider}:sign-in`)
    expect(world.store.connectionOf(sessionId)).toBe(`${provider}:sign-in`)

    expect(f.renewed).toEqual([provider])

    await host.close(sessionId, sink)
    const before = f.launched.length
    await host.resumeSession(sessionId, sink)
    expect(f.launched.slice(before)).toContain(`${provider}:sign-in`)
  })

  it(`${provider}: a start on an added key connection renews no login`, async () => {
    const f = fixture()
    const added = addProviderConnection(world.db, { provider, name: 'Fictional harbour' })

    await host.createSession(
      {
        provider,
        profileId: 'fern',
        connectionId: added.id,
        model: `fake-${provider}-a`,
        reasoningEffort: 'medium',
      },
      sink,
    )

    expect(f.launched.at(-1)).toBe(added.id)
    expect(f.renewed).toEqual([])
  })

  it(`${provider}: with a saved key and no sign-in, the model read and explicitly named start use the key`, async () => {
    const folder = mkdtempSync(join(tmpdir(), 'fictional-door-keys-'))
    try {
      const keys = await ApiKeys.open(folder)
      expect(await keys.set(provider, 'sk-fictional-door-key-0000000000')).toBeNull()
      const f = fixture(keys)

      await host.modelList(provider, 'fern')
      const { sessionId } = await host.createSession(
        {
          provider,
          profileId: 'fern',
          connectionId: `${provider}:api-key`,
          model: `fake-${provider}-a`,
          reasoningEffort: 'medium',
        },
        sink,
      )

      expect(new Set(f.launched)).toEqual(new Set([`${provider}:api-key`]))
      expect(world.store.connectionOf(sessionId)).toBe(`${provider}:api-key`)
      expect(f.renewed).toEqual([])

      // A new start names the sign-in after removal. The earlier conversation keeps its key binding.
      await keys.remove(provider)
      await host.createSession(
        {
          provider,
          profileId: 'fern',
          connectionId: `${provider}:sign-in`,
          model: `fake-${provider}-a`,
          reasoningEffort: 'medium',
        },
        sink,
      )
      expect(f.launched.at(-1)).toBe(`${provider}:sign-in`)
      expect(world.store.connectionOf(sessionId)).toBe(`${provider}:api-key`)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  it(`${provider}: a launch carries its connection’s revision, and an unsaved one starts nothing`, async () => {
    const f = fixture()
    const added = addProviderConnection(world.db, { provider, name: 'Fictional harbour' })

    expect(await f.door.launch(added.id, 'fern')).toMatchObject({ revision: added.id.length })
    await expect(f.door.launch(`${provider}:not-saved`, 'fern')).rejects.toThrow()
    expect(f.launched).toEqual([added.id])
  })

  it(`${provider}: a check that names no connection is of the one a new conversation gets`, async () => {
    const f = fixture()

    const asked = { kind: 'checkProviderAuth', provider, profileId: 'fern' } as const
    await executeRuntimeCommand(host, sink, asked)

    expect(f.checked.mock.calls).toEqual([[`${provider}:sign-in`]])
  })

  it(`${provider}: a launch says how its connection’s login renews, and a key has none`, async () => {
    const f = fixture()
    const added = addProviderConnection(world.db, { provider, name: 'Fictional harbour' })

    const onSignIn = await f.door.launch(`${provider}:sign-in`, 'fern')
    const onKey = await f.door.launch(added.id, 'fern')

    expect(onSignIn.renewal).toBe(f.modules[provider].auth.renewal)
    expect(onKey.renewal).toBeUndefined()
  })

  it(`${provider}: an older conversation’s answer carries when the key beside the sign-in was saved`, async () => {
    const folder = mkdtempSync(join(tmpdir(), 'fictional-door-keys-'))
    try {
      const keys = await ApiKeys.open(folder)
      expect(await keys.set(provider, 'sk-fictional-door-key-0000000000')).toBeNull()

      expect(fixture(keys, true).door.unrecorded(provider)).toEqual({
        connectionId: `${provider}:sign-in`,
        keySince: { connectionId: `${provider}:api-key`, since: keys.status(provider).setAt },
      })
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  it(`${provider}: the program's login applies to a sign-in, never to a key`, () => {
    const { door } = fixture()
    const added = addProviderConnection(world.db, { provider, name: 'Fictional harbour' })

    expect(door.runsOnTheProgramLogin(provider, `${provider}:sign-in`)).toBe(true)
    expect(door.runsOnTheProgramLogin(provider, `${provider}:api-key`)).toBe(false)
    expect(door.runsOnTheProgramLogin(provider, added.id)).toBe(false)
  })

  it(`${provider}: the list marks the one connection an unasked start runs on`, async () => {
    fixture()
    addProviderConnection(world.db, { provider, name: 'Fictional harbour' })

    const marked = host
      .connectionReads()
      .list(provider)
      .filter((one) => one.isDefault)

    expect(marked.map((one) => one.id)).toEqual([`${provider}:sign-in`])
  })

  it(`${provider}: a model read is a launch on one connection`, async () => {
    const f = fixture()

    await host.modelList(provider, 'fern')

    expect(f.launched).toEqual([`${provider}:sign-in`])
    // A model read renews no login.
    expect(f.renewed).toEqual([])
  })
}

it('a pick is remembered on its conversation’s connection at start and on a model change', async () => {
  fixture()
  const added = addProviderConnection(world.db, { provider: 'codex', name: 'Fictional harbour' })
  const on = (connectionId: string): string | null =>
    world.store.lastPicked('codex', connectionId)?.model ?? null

  const created = (await executeRuntimeCommand(host, sink, {
    kind: 'createSession',
    provider: 'codex',
    profileId: 'fern',
    connectionId: added.id,
    approvalMode: 'ask',
    model: 'fake-codex-b',
  })) as { sessionId: string }
  await vi.waitFor(() => expect(on(added.id)).toBe('fake-codex-b'))

  await host.setSessionSetting(created.sessionId, { kind: 'model', model: 'fake-codex-a' }, sink)
  expect(on(added.id)).toBe('fake-codex-a')

  await host.setSessionSetting(created.sessionId, { kind: 'model', model: 'fake-codex-b' }, sink)
  expect(on(added.id)).toBe('fake-codex-b')
  expect(on('codex:sign-in')).toBeNull()

  await executeRuntimeCommand(host, sink, {
    kind: 'createSession',
    provider: 'codex',
    profileId: 'fern',
    connectionId: 'codex:sign-in',
    approvalMode: 'ask',
    model: 'fake-codex-a',
  })
  await vi.waitFor(() =>
    expect([on('codex:sign-in'), on(added.id)]).toEqual(['fake-codex-a', 'fake-codex-b']),
  )
})
