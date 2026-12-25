import { expect, it } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import {
  addProviderConnection,
  addServerConnection,
  removeProviderConnection,
} from '../src/main/connections/records'
import { ApiKeys } from '../src/main/connections/secrets'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { RuntimeHost } from './helpers/test-host'
import type { AServiceWorld } from './helpers/a-service-world'
import { aFernCodexWorld, closeAfterEach } from './helpers/a-fern-codex-world'
import { withADoor } from './helpers/a-door'

let world: AServiceWorld
let host: RuntimeHost
closeAfterEach(() => ({ host, world }))

async function fixture(on: 'a key' | 'a server' = 'a key') {
  const codex = aFernCodexWorld(true)
  world = codex.world
  const { native, homeOf } = codex
  const input = { provider: 'codex', name: 'Fictional bakery' } as const
  const added =
    on === 'a server'
      ? addServerConnection(world.db, { ...input, host: 'fictional-oven' })
      : addProviderConnection(world.db, input)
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
  // No server is reached here, so a conversation of one starts on this Mac and is recorded there.
  const connectionId = on === 'a server' ? 'codex:sign-in' : added.id
  const created = await host.createSession(
    { provider: 'codex', profileId: 'fern', connectionId, model: 'fictional-small' },
    world.window,
  )
  world.db
    .prepare('UPDATE provider_session SET connection_id = ? WHERE id = ?')
    .run(added.id, created.sessionId)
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

it('shows a recorded first key as removed and offers a spare after restart', async () => {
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
  const { sessionId } = await host.createSession(
    {
      provider: 'codex',
      profileId: 'fern',
      model: 'fictional-small',
      connectionId: 'codex:api-key',
    },
    world.window,
  )
  const spare = addProviderConnection(world.db, { provider: 'codex', name: 'Fictional spare' })
  await keys.set('codex', 'fictional-spare-key', spare.id) // gitleaks:allow — a made-up key
  await removeProviderConnection(world.db, keys, {
    provider: 'codex',
    connectionId: 'codex:api-key',
  })

  // As a later build finds the data: the app starts over it.
  await host.closeAll()
  host = started()
  const recorded = world.store.connectionOf(sessionId)
  expect(recorded).not.toBe('codex:api-key')
  const choices = await host.providerLaunchChoices('codex', 'fern', recorded ?? undefined)
  const ids = choices.connections?.map((row) => row.id)
  expect(ids).toContain(spare.id)
  expect(ids).not.toContain('codex:api-key')
  expect(choices.connections?.find((row) => row.id === recorded)?.name).toBe('API key (removed)')
})

it('refuses a named removed connection and starts on a newly named connection after restart', async () => {
  const { added, sessionId, restart } = await fixture()
  await restart()
  const input = { provider: 'codex', profileId: 'fern', model: 'fictional-small' } as const
  await expect(
    host.createSession({ ...input, connectionId: added.id }, world.window),
  ).rejects.toThrow('unavailable')
  const next = await host.createSession({ ...input, connectionId: 'codex:sign-in' }, world.window)
  expect(next.connectionId).toBe('codex:sign-in')
  expect(world.store.connectionOf(sessionId)).toBe(added.id)
})

it.each([
  ['a server', 'This server was removed. Start a new conversation to go on.'],
  ['a key', 'The selected connection is unavailable'],
] as const)('says why a message cannot go when %s was removed', async (on, why) => {
  const { added, sessionId, restart } = await fixture(on)
  await restart()

  const answer = await host.send(sessionId, 'Is the oven still warm?', world.window)
  expect(answer?.kept.why).toBe(why)
  expect(world.store.connectionOf(sessionId)).toBe(added.id)
})

it('tells an agent that writes to it that the server was removed', async () => {
  const { sessionId, restart } = await fixture('a server')
  await restart()
  const helper = await host.createSession(
    { provider: 'codex', profileId: 'fern', connectionId: 'codex:sign-in' },
    world.window,
  )

  const said = await agentToolsFor(host, helper.sessionId)
    .tools.find((one) => one.name === 'message_agent')!
    .call({ agent: sessionId, text: 'Is the oven still warm?' })
  expect(said.text).toContain('This conversation did not start. This server was removed.')
})
