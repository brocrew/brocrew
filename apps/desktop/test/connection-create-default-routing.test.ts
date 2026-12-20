import { afterEach, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { PROVIDER_NAME } from '../src/shared/runtime-ipc'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { callOn, wholeAnswerOn } from './helpers/call-tool'
import type { RuntimeHost, RuntimeHostDeps } from './helpers/test-host'

let world: AServiceWorld
let host: RuntimeHost
afterEach(async () => {
  await host?.closeAll()
  await world?.cleanUp()
  vi.restoreAllMocks()
})

async function fixture(caller: Provider) {
  world = aServiceWorld()
  world.anAgent('caller', 'normal', caller)
  host = world.aHost()
  const { sessionId } = await host.createSession(
    {
      provider: caller,
      profileId: 'caller',
      connectionId: `${caller}:sign-in`,
      model: `fake-${caller}-a`,
    },
    world.window,
  )
  const deps = Reflect.get(host, 'deps') as RuntimeHostDeps
  return { sessionId, deps }
}

for (const caller of ['claude', 'codex'] as const) {
  for (const named of [false, true]) {
    it(`${caller}: creating a profile ${named ? 'with' : 'without'} a provider starts no conversation`, async () => {
      const { sessionId } = await fixture(caller)
      const other = caller === 'claude' ? 'codex' : 'claude'
      const conversations = world.conversationsRecorded()
      const starts = [...world.startedAs]
      const prepared = [...world.preparedIn]
      const answer = await callOn(agentToolsFor(host, sessionId), 'create_agent', {
        profile_slug: 'minted',
        ...(named ? { provider: other } : {}),
      })
      expect(answer['outcome']).toBe('ok')
      expect(world.store.agentIdentities().find((one) => one.slug === 'minted')?.provider).toBe(
        named ? other : caller,
      )
      expect(world.conversationsRecorded()).toBe(conversations)
      expect(world.startedAs).toEqual(starts)
      expect(world.preparedIn).toEqual(prepared)
    })
  }
}

it('give_work points to the set-up connections and create_agent describes choices for services', async () => {
  const { sessionId, deps } = await fixture('codex')
  deps.door = {
    ...deps.door,
    connections: {
      ...deps.door.connections,
      list: () => [
        {
          id: 'codex-a',
          provider: 'codex',
          name: 'Fictional endpoint A',
          kind: 'fictional',
          status: { state: 'usable', login: 'account', expiresAt: null },
        },
        {
          id: 'codex:api-key',
          provider: 'codex',
          name: 'Fictional API key',
          kind: 'fictional',
          status: { state: 'absent', reason: 'No key is saved.' },
        },
      ],
    },
  }
  const set = agentToolsFor(host, sessionId, {}, () => deps.door.connections.list())
  const { tools } = set
  const give = tools.find((one) => one.name === 'give_work')?.input as Record<
    string,
    { readonly description?: string }
  >
  const create = tools.find((one) => one.name === 'create_agent')?.input as Record<
    string,
    { readonly description?: string }
  >
  expect(give['connectionId']?.description).toContain('Call list_profiles for current connections.')
  const listed = await wholeAnswerOn(set, 'list_profiles')
  expect(listed.text).toContain(`Fictional endpoint A (codex-a, ${PROVIDER_NAME['codex']})`)
  expect(listed.text).toContain('Fictional API key (codex:api-key, Codex, needs attention)')
  expect(listed.structured['connections']).toEqual([
    { id: 'codex-a', name: 'Fictional endpoint A', provider: 'codex', needs_attention: false },
    { id: 'codex:api-key', name: 'Fictional API key', provider: 'codex', needs_attention: true },
  ])
  expect(create).toHaveProperty('provider')
  for (const field of ['connectionId', 'model', 'effort']) {
    expect(create[field]?.description).toContain('service')
  }
})

it('a normal profile cannot save a default connection, model or effort at creation', async () => {
  const { sessionId } = await fixture('codex')
  const answer = await callOn(agentToolsFor(host, sessionId), 'create_agent', {
    profile_slug: 'minted',
    connectionId: 'codex:sign-in',
    model: 'fake-codex-a',
    effort: 'medium',
  })

  expect(answer).toMatchObject({
    outcome: 'refused',
    rail: 'malformed-request',
    detail: {
      problems: [
        'connectionId takes a string for a service only',
        'model takes a string for a service only',
        'effort takes a string for a service only',
      ],
    },
  })
  expect(world.store.agentIdentities().some((one) => one.slug === 'minted')).toBe(false)
})

it('list_profiles says when no connections are set up', async () => {
  const { deps, sessionId } = await fixture('codex')
  deps.door = { ...deps.door, connections: { ...deps.door.connections, list: () => [] } }
  const set = agentToolsFor(host, sessionId, {}, () => deps.door.connections.list())
  const listed = await wholeAnswerOn(set, 'list_profiles')
  expect(listed.text).toContain('No connections are set up.')
  expect(listed.structured['connections']).toEqual([])
})
