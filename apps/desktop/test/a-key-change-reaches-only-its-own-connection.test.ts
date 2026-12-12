import { expect, it, vi } from 'vitest'
import type { ModelChoice, RuntimeEvent } from '@brobot2/runtime'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { ProviderConnection } from '@brobot2/shared'
import {
  addProviderConnection,
  listProviderConnections,
  removedProviderConnection,
  removeProviderConnection,
  resolveProviderConnection,
} from '../src/main/connections/records'
import { ApiKeys } from '../src/main/connections/secrets'
import { executeRuntimeCommand, runtimeCommandSchema } from '../src/main/runtime/ipc'
import type { TestHostDeps as RuntimeHostDeps } from './helpers/test-host'
import { RuntimeHost } from './helpers/test-host'
import type { AServiceWorld } from './helpers/a-service-world'
import { aFernCodexWorld, closeAfterEach } from './helpers/a-fern-codex-world'
import { withADoor, type DoorPieces } from './helpers/a-door'

/** Every key here is a made-up string. */
let world: AServiceWorld
let host: RuntimeHost
closeAfterEach(() => ({ host, world }))

/** The list a made-up account is offered: one model and one effort, both named after it. */
function offered(account: string): ModelChoice[] {
  return [
    {
      id: `fictional-${account}-model`,
      label: account,
      isDefault: true,
      efforts: [{ id: `${account}-effort`, label: account }],
      defaultEffort: `${account}-effort`,
    },
  ]
}

async function fixture() {
  const codex = aFernCodexWorld(false)
  world = codex.world
  const { native, homeOf } = codex
  const keys = await ApiKeys.open(world.folder, () => 0)
  const launches: { connection: ProviderConnection | undefined; runtime: FakeRuntime }[] = []
  const asked = vi.fn(async () => ({ ok: true as const }))
  /** A launch waits on this, which a case may hold back. */
  const gate = { wait: Promise.resolve() }
  /** The account behind each model read, in order. */
  const reads: string[] = []
  let serial = 0
  host = new RuntimeHost(
    withADoor({
      ...codex.deps,
      apiKeys: keys,
      askTheProvider: asked,
      addConnection: (input) => addProviderConnection(world.db, input),
      removeConnection: (input) => removeProviderConnection(world.db, keys, input),
      prepareProviderLaunch: async (p, profile, connection) => {
        // As a real launch does: a key connection runs on its own key, a sign-in on none.
        const account =
          connection?.authMethod === 'api-key'
            ? ((await keys.read('codex', connection.id)) ?? 'no-key')
            : 'subscription'
        const runtime = new FakeRuntime(p, { sessions: native })
        vi.spyOn(runtime, 'listModels').mockImplementation(async () => {
          reads.push(account)
          return offered(account)
        })
        vi.spyOn(runtime, 'start')
        vi.spyOn(runtime, 'resume')
        launches.push({ connection, runtime })
        await gate.wait
        return { home: homeOf(p, profile), runtime }
      },
      newSessionId: () => `fictional-own-key-${++serial}`,
    }),
  )
  const run = (command: Record<string, unknown>) =>
    executeRuntimeCommand(host, world.window, runtimeCommandSchema.parse(command))
  const add = async (name: string, key: string) => {
    const added = (await run({
      kind: 'addProviderConnection',
      provider: 'codex',
      kindId: 'codex-api-key',
      name,
      fields: { key },
    })) as { connection: ProviderConnection }
    return added.connection
  }
  const startOn = async (connectionId: string) => {
    const created = await host.createSession(
      { provider: 'codex', profileId: 'fern', connectionId, model: 'fictional-small' },
      world.window,
    )
    const runtime = launches
      .filter((launch) => vi.mocked(launch.runtime.start).mock.calls.length > 0)
      .at(-1)!.runtime
    const handle = (await vi.mocked(runtime.start).mock.results[0]!.value) as unknown as {
      push(event: RuntimeEvent): void
      send(...words: unknown[]): unknown
    }
    return { sessionId: created.sessionId, handle }
  }
  const status = (connectionId?: string) =>
    run({
      kind: 'apiKeyStatus',
      provider: 'codex',
      ...(connectionId === undefined ? {} : { connectionId }),
    })
  const setKey = (key: string, connectionId?: string) =>
    run({
      kind: 'setApiKey',
      provider: 'codex',
      key,
      ...(connectionId === undefined ? {} : { connectionId }),
    })
  const list = (connectionId: string) => host.modelList('codex', 'fern', connectionId)
  return { keys, run, add, startOn, status, launches, asked, reads, setKey, list, gate }
}

it('adds a connection with its key, and a refused key adds nothing', async () => {
  const f = await fixture()
  const added = await f.add('Fictional bakery', 'fictional-bakery-key')
  expect(await f.keys.read('codex', added.id)).toBe('fictional-bakery-key')

  const refused = await f.run({
    kind: 'addProviderConnection',
    provider: 'codex',
    name: 'Fictional harbour',
    kindId: 'codex-api-key',
    fields: { key: 'two words' },
  })
  expect(refused).toEqual({ refused: 'Paste the key without spaces.' })
  expect(listProviderConnections(world.db, 'codex').map((row) => row.name)).not.toContain(
    'Fictional harbour',
  )
})

it('sets, checks and removes the named connection’s key and no other', async () => {
  const f = await fixture()
  await f.run({ kind: 'setApiKey', provider: 'codex', key: 'fictional-built-in-key' })
  const added = await f.add('Fictional bakery', 'fictional-bakery-key')

  await f.run({
    kind: 'setApiKey',
    provider: 'codex',
    key: 'fictional-new-bakery-key',
    connectionId: added.id,
  })
  expect(await f.keys.read('codex')).toBe('fictional-built-in-key')

  await f.run({ kind: 'checkApiKey', provider: 'codex', connectionId: added.id })
  expect(f.asked).toHaveBeenLastCalledWith('codex', 'fictional-new-bakery-key')

  await f.run({ kind: 'removeApiKey', provider: 'codex', connectionId: added.id })
  expect(await f.status(added.id)).toMatchObject({ set: false })
  expect(await f.status()).toMatchObject({ set: true })
})

it('a key command naming a sign-in connection is refused', async () => {
  const f = await fixture()
  await expect(
    f.run({
      kind: 'setApiKey',
      provider: 'codex',
      key: 'fictional-key',
      connectionId: 'codex:sign-in',
    }),
  ).rejects.toThrow('This connection takes no key.')
})

it('a refused bill is remembered of the connection that spent, not of the built-in key', async () => {
  const f = await fixture()
  await f.run({ kind: 'setApiKey', provider: 'codex', key: 'fictional-built-in-key' })
  const added = await f.add('Fictional bakery', 'fictional-bakery-key')
  const running = await f.startOn(added.id)

  running.handle.push({ type: 'turn', state: 'failed', billingRefused: true, onAKey: true })

  await vi.waitFor(async () => expect(await f.status(added.id)).toHaveProperty('refusedForBilling'))
  expect(await f.status()).not.toHaveProperty('refusedForBilling')
})

it('only a conversation on the changed connection starts over for its new key', async () => {
  const f = await fixture()
  await f.run({ kind: 'setApiKey', provider: 'codex', key: 'fictional-built-in-key' })
  const added = await f.add('Fictional bakery', 'fictional-bakery-key')
  const onBuiltIn = await f.startOn('codex:api-key')
  const onAdded = await f.startOn(added.id)

  await f.run({
    kind: 'setApiKey',
    provider: 'codex',
    key: 'fictional-new-bakery-key',
    connectionId: added.id,
  })
  const before = f.launches.length
  await host.send(onBuiltIn.sessionId, 'Continue the fictional plan.', world.window)
  onBuiltIn.handle.push({ type: 'turn', state: 'completed' })
  // A reopen can follow the send, so count once the turn is over.
  await vi.waitFor(() =>
    expect(world.window.messages).toContainEqual(
      expect.objectContaining({
        sessionId: onBuiltIn.sessionId,
        event: expect.objectContaining({ type: 'turn', state: 'completed' }),
      }),
    ),
  )
  expect(f.launches).toHaveLength(before)

  await host.send(onAdded.sessionId, 'Continue the fictional plan.', world.window)
  await vi.waitFor(() => expect(f.launches.length).toBeGreaterThan(before))
  expect(f.launches.at(-1)!.connection?.id).toBe(added.id)
})

it('offers an added key connection by its own key', async () => {
  const f = await fixture()
  const added = await f.add('Fictional bakery', 'fictional-bakery-key')

  const choices = await host.providerLaunchChoices('codex', 'fern')

  const offered = choices.connections?.find((row) => row.id === added.id)
  expect(offered?.auth).toMatchObject({ state: 'usable', login: 'api-key' })
  expect(choices.connections?.map((row) => row.id)).not.toContain('codex:api-key')
})

it('removing a connection by command deletes its key', async () => {
  const f = await fixture()
  const added = await f.add('Fictional bakery', 'fictional-bakery-key')

  await f.run({ kind: 'removeProviderConnection', provider: 'codex', connectionId: added.id })

  expect(f.keys.status('codex', added.id).set).toBe(false)
  expect(listProviderConnections(world.db, 'codex').map((row) => row.id)).not.toContain(added.id)
})

it.each(['removeApiKey', 'removeProviderConnection'])(
  'after %s the running program gets no further message on that key',
  async (kind) => {
    const f = await fixture()
    const added = await f.add('Fictional bakery', 'fictional-bakery-key')
    const running = await f.startOn(added.id)
    const reached = vi.spyOn(running.handle, 'send')

    await f.run({ kind, provider: 'codex', connectionId: added.id })
    await host.send(running.sessionId, 'Continue the fictional plan.', world.window).catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 100))

    expect(reached).not.toHaveBeenCalled()
  },
)

it.each(['removeApiKey', 'removeProviderConnection'])(
  'a key added after %s on the first key never reaches what ran on it',
  async (kind) => {
    const f = await fixture()
    await f.setKey('fictional-first-key')
    const running = await f.startOn('codex:api-key')
    world.store.setModelChoice('fern', {
      provider: 'codex',
      connectionId: 'codex:api-key',
      model: 'fictional-small',
      effort: null,
    })

    await f.run({ kind, provider: 'codex', connectionId: 'codex:api-key' })
    await f.setKey('fictional-second-key')

    const left = world.store.connectionOf(running.sessionId)!
    expect(left).not.toBe('codex:api-key')
    expect(removedProviderConnection(world.db, 'codex', left)?.name).toMatch(/\(removed\)$/)
    expect(world.store.modelChoiceOf('fern')?.connectionId).toBe(left)
    const choices = await host.providerLaunchChoices('codex', 'fern', left)
    expect(choices.ready).toBe(false)
    // The open conversation is told where it went, so its header stops naming the first key.
    const told = world.window.livenessMessages.filter((one) => one.sessionId === running.sessionId)
    expect(told.at(-1)?.liveness.connectionId).toBe(left)
  },
)

it.each(['removeApiKey', 'removeProviderConnection'])(
  'a conversation still starting at %s of the first key is not recorded on it',
  async (kind) => {
    const f = await fixture()
    await f.setKey('fictional-first-key')
    let release!: () => void
    f.gate.wait = new Promise<void>((resolve) => {
      release = resolve
    })
    const starting = host.createSession(
      { provider: 'codex', profileId: 'fern', connectionId: 'codex:api-key' },
      world.window,
    )
    const refused = expect(starting).rejects.toThrow('unavailable')
    await vi.waitFor(() => expect(f.launches).toHaveLength(1))

    await f.run({ kind, provider: 'codex', connectionId: 'codex:api-key' })
    await f.setKey('fictional-second-key')
    release()

    await refused
    expect(
      world.db
        .prepare("SELECT count(*) AS n FROM provider_session WHERE connection_id = 'codex:api-key'")
        .get(),
    ).toEqual({ n: 0 })
  },
)

it('removing a first key nothing ran on leaves no removed row behind', async () => {
  const f = await fixture()
  await f.setKey('fictional-first-key')

  await f.run({ kind: 'removeApiKey', provider: 'codex' })

  expect(
    world.db.prepare('SELECT count(*) AS n FROM provider_connection WHERE enabled = 0').get(),
  ).toEqual({ n: 0 })
})

it('with only an added key, a check that names no connection answers for that key', async () => {
  const f = await fixture()
  const added = await f.add('Fictional bakery', 'fictional-bakery-key')
  const deps = Reflect.get(host, 'deps') as RuntimeHostDeps
  const connectionFor: DoorPieces['connectionFor'] = (provider, connectionId) =>
    resolveProviderConnection(world.db, {
      provider,
      connectionId,
      keySaved: false,
      addedKeySaved: (id) => f.keys.status(provider, id).set,
      signInHeld: () => false,
    })
  deps.door = withADoor({
    ...deps,
    door: undefined,
    apiKeys: f.keys,
    listConnections: () => listProviderConnections(world.db, 'codex'),
    connectionFor,
  }).door

  expect(await host.checkProviderAuth('codex', 'fern')).toEqual({
    state: 'usable',
    login: 'api-key',
    expiresAt: null,
  })
  expect(connectionFor('codex').id).toBe(added.id)
})

// Card 992: an added Codex key has its own models and efforts.
it('lists each added key’s own models and efforts, and starts on them', async () => {
  const f = await fixture()
  const bakery = (await f.add('Fictional bakery', 'bakery')).id
  const harbour = (await f.add('Fictional harbour', 'harbour')).id

  for (const [connectionId, account] of [
    [bakery, 'bakery'],
    [harbour, 'harbour'],
    ['codex:sign-in', 'subscription'],
  ] as const) {
    const list = await f.list(connectionId)
    expect(list.models.map((row) => [row.id, row.efforts?.map((one) => one.id)])).toEqual([
      [`fictional-${account}-model`, [`${account}-effort`]],
    ])
    expect(list.startsOn).toMatchObject({
      model: `fictional-${account}-model`,
      effort: `${account}-effort`,
    })
  }

  const created = await host.createSession(
    { provider: 'codex', profileId: 'fern', connectionId: harbour },
    world.window,
  )
  expect(world.store.findLive(created.sessionId)?.model).toBe('fictional-harbour-model')
})

it('reads again only the list of the added key that changed', async () => {
  const f = await fixture()
  const bakery = (await f.add('Fictional bakery', 'bakery')).id
  const harbour = (await f.add('Fictional harbour', 'harbour')).id
  const all = async () => {
    for (const id of [bakery, harbour, 'codex:sign-in']) await f.list(id)
  }
  await all()
  f.reads.length = 0

  await f.setKey('orchard', bakery)
  await all()
  expect(f.reads).toEqual(['orchard'])
  expect((await f.list(bakery)).models[0]?.id).toBe('fictional-orchard-model')

  f.reads.length = 0
  await f.setKey('quarry')
  await all()
  expect(f.reads).toEqual([])
})
