import { expect, it } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { addProviderConnection, removeProviderConnection } from '../src/main/connections/records'
import { ApiKeys } from '../src/main/connections/secrets'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import type { AServiceWorld } from './helpers/a-service-world'
import { aFernCodexWorld, closeAfterEach } from './helpers/a-fern-codex-world'
import { withADoor } from './helpers/a-door'

let world: AServiceWorld
let host: RuntimeHost
closeAfterEach(() => ({ host, world }))

/** With `agentsDefault`, the agent's own model and effort is set on the connection too. */
async function fixture(agentsDefault = false, removed = true) {
  const codex = aFernCodexWorld(true)
  world = codex.world
  const { native, homeOf } = codex
  const added = addProviderConnection(world.db, { provider: 'codex', name: 'Fictional bakery' })
  let serial = 0
  const started = () =>
    new RuntimeHost(
      withADoor({
        ...codex.deps,
        prepareProviderLaunch: async (p, profile) => ({
          home: homeOf(p, profile),
          runtime: new FakeRuntime(p, { sessions: native }),
        }),
        newSessionId: () => `fictional-removed-connection-${++serial}`,
      }),
    )
  host = started()
  const restart = async () => {
    await host.closeAll()
    host = started()
  }
  const created = await host.createSession(
    { provider: 'codex', profileId: 'fern', connectionId: added.id, model: 'fictional-small' },
    world.window,
  )
  if (agentsDefault)
    expect(
      await host.setAgentModelAndEffort('fern', {
        provider: 'codex',
        model: 'fictional-small',
        effort: null,
        connectionId: added.id,
      }),
    ).toMatchObject({ ok: true })
  // What `removeProviderConnection` leaves of a connection a conversation records.
  if (removed)
    world.db
      .prepare('UPDATE provider_connection SET name = ?, enabled = 0 WHERE id = ?')
      .run('Fictional bakery (removed)', added.id)
  return { added, sessionId: created.sessionId, restart }
}

it('shows the removed connection to what records it, with the others still offered', async () => {
  const { added } = await fixture()
  const choices = await host.providerLaunchChoices('codex', 'fern', added.id)

  expect(choices.defaultConnectionId).toBe(added.id)
  expect(choices.ready).toBe(false)
  expect(choices.list.models).toEqual([])
  expect(choices.connections?.find((row) => row.id === added.id)).toMatchObject({
    name: 'Fictional bakery (removed)',
    auth: { state: 'absent', reason: 'This connection was removed. Pick another.' },
  })
  expect(choices.connections?.map((row) => row.id)).toContain('codex:sign-in')

  const forAnother = await host.providerLaunchChoices('codex', 'fern')
  expect(forAnother.connections?.map((row) => row.id)).not.toContain(added.id)
})

it('moves the conversation only when someone picks another connection', async () => {
  const { added, sessionId } = await fixture()
  expect(world.store.connectionOf(sessionId)).toBe(added.id)

  await host.setSessionSetting(
    sessionId,
    { kind: 'model', model: 'fictional-large', connectionId: 'codex:sign-in' },
    world.window,
  )
  expect(world.store.connectionOf(sessionId)).toBe('codex:sign-in')
})

it('still says how an agent starts when its own default is on the removed connection', async () => {
  const { added } = await fixture(true)

  expect(
    host.resolveProviderLaunch({ profileId: 'fern', askedProvider: null, providers: [] }),
  ).toMatchObject({ connectionId: added.id })
  const choices = await host.providerLaunchChoices('codex', 'fern')
  expect(choices.defaultConnectionId).toBe(added.id)
  expect(choices.connections?.map((row) => row.id)).toContain('codex:sign-in')
})

it('refuses a start on the removed default until another is saved, and moves nothing itself', async () => {
  await fixture(true)
  const before = host.agentModelAndEffort('fern')

  await expect(
    host.createSession({ provider: 'codex', profileId: 'fern' }, world.window),
  ).rejects.toThrow('unavailable')
  expect(host.agentModelAndEffort('fern')).toEqual(before)

  expect(
    await host.setAgentModelAndEffort('fern', {
      provider: 'codex',
      model: 'fictional-small',
      effort: null,
      connectionId: 'codex:sign-in',
    }),
  ).toMatchObject({ ok: true })
  const started = await host.createSession({ provider: 'codex', profileId: 'fern' }, world.window)
  expect(started.connectionId).toBe('codex:sign-in')
})

it('offers the removed first key by that name only, not its emptied row', async () => {
  const codex = aFernCodexWorld(true)
  world = codex.world
  const keys = await ApiKeys.open(world.folder)
  await keys.set('codex', 'fictional-first-key') // gitleaks:allow — a made-up key
  const started = () =>
    new RuntimeHost(
      withADoor({
        ...codex.deps,
        apiKeys: keys,
        newSessionId: () => 'fictional-removed-first-key',
      }),
    )
  host = started()
  expect(
    await host.setAgentModelAndEffort('fern', {
      provider: 'codex',
      model: 'fictional-small',
      effort: null,
      connectionId: 'codex:api-key',
    }),
  ).toMatchObject({ ok: true })
  const spare = addProviderConnection(world.db, { provider: 'codex', name: 'Fictional spare' })
  await keys.set('codex', 'fictional-spare-key', spare.id) // gitleaks:allow — a made-up key
  await removeProviderConnection(world.db, keys, {
    provider: 'codex',
    connectionId: 'codex:api-key',
  })

  // As a later build finds the data: the app starts over it.
  await host.closeAll()
  host = started()
  const choices = await host.providerLaunchChoices('codex', 'fern')
  expect(
    host.resolveProviderLaunch({ profileId: 'fern', askedProvider: null, providers: [] })
      .connectionId,
  ).toBe(choices.defaultConnectionId)

  const ids = choices.connections?.map((row) => row.id)
  expect(ids).toContain(spare.id)
  expect(ids).not.toContain('codex:api-key')
  expect(choices.defaultConnectionId).toBe(host.agentModelAndEffort('fern')?.connectionId)
  expect(choices.connections?.find((row) => row.id === choices.defaultConnectionId)?.name).toBe(
    'API key (removed)',
  )
  expect(
    await host.setAgentModelAndEffort('fern', {
      provider: 'codex',
      model: 'fictional-small',
      effort: null,
      connectionId: spare.id,
    }),
  ).toMatchObject({ ok: true })
  expect(host.agentModelAndEffort('fern')?.connectionId).toBe(spare.id)
})

it('says the same after a restart, and keeps the default picked in its place', async () => {
  const { added, restart } = await fixture(true)
  await restart()

  expect(
    host.resolveProviderLaunch({ profileId: 'fern', askedProvider: null, providers: [] }),
  ).toMatchObject({ connectionId: added.id })
  expect(
    await host.setAgentModelAndEffort('fern', {
      provider: 'codex',
      model: 'fictional-small',
      effort: null,
      connectionId: 'codex:sign-in',
    }),
  ).toMatchObject({ ok: true })

  await restart()

  const resolved = host.resolveProviderLaunch({
    profileId: 'fern',
    askedProvider: null,
    providers: [],
  })
  expect(resolved.connectionId).toBe('codex:sign-in')
  const next = await host.createSession({ provider: 'codex', profileId: 'fern' }, world.window)
  expect(next.connectionId).toBe('codex:sign-in')
})

for (const removed of [true, false]) {
  const says = removed ? 'takes the place of a removed default’s' : 'leaves a live default’s'
  it(`a pick in a conversation ${says} connection`, async () => {
    const { added, sessionId } = await fixture(true, removed)

    const { thePick } = await host.setSessionSetting(
      sessionId,
      { kind: 'model', model: 'fake-codex-a', connectionId: 'codex:sign-in' },
      world.window,
    )

    expect(thePick).toMatchObject({ itsAgentsDefault: true })
    expect(host.agentModelAndEffort('fern')).toMatchObject({
      model: 'fake-codex-a',
      connectionId: removed ? 'codex:sign-in' : added.id,
    })
  })
}
