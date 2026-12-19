import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { resolveProviderConnection } from '../src/main/connections/records'
import type { AppDatabase } from '../src/main/db/connection'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { aSignInRecord, type DoorPieces } from './helpers/a-door'
import { acceptedGive, aServiceWorld, callAs, type AServiceWorld } from './helpers/a-service-world'

/**
 * Where a conversation's row is made, it says which connection it is on. These are the ways a host
 * makes one for itself; rows taken in from outside are in
 * a-conversation-taken-into-the-library-records-its-connection.test.ts.
 */

const KEY = 'claude:api-key'
const KEY_PICK = { connectionId: KEY, model: 'fake-claude-a', effort: 'medium' }

let world: AServiceWorld
let host: RuntimeHost
beforeEach(() => {
  world = aServiceWorld()
})
afterEach(async () => {
  await world.cleanUp()
  vi.restoreAllMocks()
})

function asTheAppResolves(db: () => AppDatabase): NonNullable<DoorPieces['connectionFor']> {
  return (provider, connectionId) =>
    resolveProviderConnection(db(), {
      provider,
      connectionId,
      keySaved: true,
      signInHeld: () => false,
    })
}

/** A host reads the services list as it starts, so a service is made before it. */
const aHost = (): RuntimeHost =>
  (host = world.aHost({ connectionFor: asTheAppResolves(() => world.db) }))

/** The connection of every conversation recorded for an agent. */
const recordedFor = (profile: string): (string | null)[] =>
  (
    world.db.prepare('SELECT id FROM provider_session WHERE profile_id = ?').all(profile) as {
      id: string
    }[]
  ).map(({ id }) => world.store.connectionOf(id))

async function aCaller(model = KEY_PICK.model): Promise<string> {
  world.anAgent('caller', 'nothing kept')
  world.store.setDefaultApprovalMode('auto')
  const { sessionId } = await aHost().createSession(
    {
      provider: 'claude',
      profileId: 'caller',
      cwd: world.folder,
      connectionId: KEY,
      model,
      reasoningEffort: KEY_PICK.effort,
    },
    world.window,
  )
  return sessionId
}

it('a person starts one', async () => {
  await aCaller()
  expect(recordedFor('caller')).toEqual([KEY])
})

it('a phone-shaped restart keeps the recorded connection and model without new choices', async () => {
  const model = 'fake-claude-b'
  const sessionId = await aCaller(model)
  await host.send(sessionId, 'Keep this conversation.', world.window)
  await host.closeAll()
  aHost()

  const answer = await executeRuntimeCommand(host, world.window, {
    kind: 'startAndSend',
    sessionId,
    text: 'Continue this conversation.',
  })

  expect(answer).toMatchObject({
    sent: {
      connectionId: KEY,
      settings: { model },
    },
  })
  expect(world.store.connectionOf(sessionId)).toBe(KEY)
  expect(world.store.whatItRunsOn(sessionId)).toMatchObject({ model })
})

it('give_work starts one', async () => {
  const caller = await aCaller()
  world.anAgent('helper', 'normal')

  const given = acceptedGive(await world.gives(host, caller, 'helper', KEY_PICK))

  expect(world.startedAs).toContain('helper')
  expect(world.store.connectionOf(given.owner)).toBe(KEY)
})

it('a give records one that is still waiting for its first start', async () => {
  const caller = await aCaller()
  world.anAgent('helper', 'normal')
  world.startsFail = true

  const given = acceptedGive(await world.gives(host, caller, 'helper', KEY_PICK))

  expect(world.store.messagesWaitingIn(given.owner)).toHaveLength(1)
  expect(world.store.connectionOf(given.owner)).toBe(KEY)
})

it('a give to a service records the service’s conversation', async () => {
  world.anAgent('browser-driver')
  const caller = await aCaller()
  expect(recordedFor('browser-driver')).toEqual([])

  const given = acceptedGive(await world.gives(host, caller, 'browser-driver', KEY_PICK))

  expect(world.store.connectionOf(given.owner)).toBe(KEY)
})

it('a person makes a service on its named connection', async () => {
  await aHost().createAgent({
    slug: 'browser-driver',
    displayName: null,
    provider: 'claude',
    asAService: true,
    ...KEY_PICK,
  })

  expect(recordedFor('browser-driver')).toEqual([KEY])
})

it('create_agent records the named connection for a service and creates no conversation for a normal agent', async () => {
  const caller = await aCaller()

  await callAs(host, caller, 'create_agent', {
    profile_slug: 'fetcher',
    kind: 'service',
    ...KEY_PICK,
  })
  await callAs(host, caller, 'create_agent', { profile_slug: 'writer' })

  expect(recordedFor('fetcher')).toEqual([KEY])
  expect(recordedFor('writer')).toEqual([])
})

it('create_agent takes the provider of the service connection', async () => {
  const caller = await aCaller()
  const connection = aSignInRecord('codex')
  vi.spyOn(host['deps'].door, 'recorded').mockReturnValue([connection])

  const created = await callAs(host, caller, 'create_agent', {
    profile_slug: 'fetcher',
    kind: 'service',
    connectionId: connection.id,
    model: 'fictional-model',
  })

  expect(created.structured).toMatchObject({ outcome: 'ok', conversation: expect.any(String) })
  expect(recordedFor('fetcher')).toEqual([connection.id])
  expect(world.store.agentIdentityOf('fetcher')?.provider).toBe(connection.provider)
})
