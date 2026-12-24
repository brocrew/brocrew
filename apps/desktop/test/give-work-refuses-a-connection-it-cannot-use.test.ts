import { afterEach, beforeEach, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import type { AgentToolset } from '@brobot2/runtime'
import {
  listProviderConnections,
  removedProviderConnection,
  resolveProviderConnection,
} from '../src/main/connections/records'
import type { RuntimeHostDeps } from '../src/main/runtime/runtime-host'
import { aServiceWorld, callAs, type AServiceWorld } from './helpers/a-service-world'
import { withADoor } from './helpers/a-door'
import { dispatchState } from './helpers/dispatch-state'
import { rawMcpWire, wholeAnswerOn } from './helpers/call-tool'

/**
 * A give that names a connection the app cannot use is refused with the choices as
 * `name (id), provider`, and which provider a connection belongs to when it is another's.
 * Made-up names only.
 */

let world: AServiceWorld
beforeEach(() => {
  world = aServiceWorld()
})
afterEach(async () => world.cleanUp())

const addConnection = (id: string, provider: Provider, name: string, enabled = 1) =>
  world.db
    .prepare(
      'INSERT INTO provider_connection(id,provider,name,auth_method,credential_source,enabled) VALUES(?,?,?,?,?,?)',
    )
    .run(id, provider, name, 'api-key', 'provider-api-key', enabled)

/** A host over the saved connections; the door lists the set-up ones: the subscriptions and the added keys. */
function aHost(codexIsSetUp = () => true) {
  const host = world.aHost()
  const deps = Reflect.get(host, 'deps') as RuntimeHostDeps
  const recorded = () =>
    (['claude', 'codex'] as const).flatMap((provider) =>
      listProviderConnections(world.db, provider),
    )
  const built = withADoor({
    ...deps,
    listConnections: recorded,
    connectionFor: (provider, connectionId) =>
      resolveProviderConnection(world.db, { provider, connectionId, keySaved: true }),
    removedConnection: (provider, id) => removedProviderConnection(world.db, provider, id),
  }).door!
  deps.door = {
    ...built,
    connections: {
      ...built.connections,
      list: () =>
        recorded()
          .filter(
            (row) => !row.id.endsWith(':api-key') && (row.id !== 'codex:sign-in' || codexIsSetUp()),
          )
          .map((row) => ({
            id: row.id,
            provider: row.provider,
            name: row.name,
            kind: 'fictional',
            status: { state: 'unknown' as const, reason: 'Not checked yet.' },
          })),
    },
  }
  return host
}

async function aWorld() {
  world.anAgent('fern', 'normal', 'claude')
  world.anAgent('moss', 'nothing kept')
  addConnection('claude-a', 'claude', 'Fern team key')
  addConnection('codex-a', 'codex', 'Harbor team key')
  addConnection('claude-gone', 'claude', 'Old key (removed)', 0)
  const host = aHost()
  const caller = await world.aPersonOpens(host, 'moss')
  const give = (more: Record<string, unknown>) =>
    callAs(host, caller, 'give_work', {
      profile: 'fern',
      to: 'new',
      conversation_title: 'Fictional job',
      title: 'Fictional refusal proof',
      brief: 'Return a fictional result.',
      definition_of_done: 'The result is recorded.',
      ...more,
    })
  return { host, give }
}

const problem = (answer: { structured: Record<string, unknown> }): string =>
  (answer.structured['detail'] as { problems: string[] }).problems[0] ?? ''

const choices = (claudeKey = 'Fern team key') =>
  `Connections you can use: subscription (claude:sign-in, Claude, you run on it); ${claudeKey} (claude-a, Claude); ChatGPT (codex:sign-in, Codex); Harbor team key (codex-a, Codex).`

it('gives a running agent the same live connections in every refusal and in the list', async () => {
  world.anAgent('fern', 'normal', 'claude')
  world.anAgent('moss', 'nothing kept')
  let codexIsSetUp = false
  const host = aHost(() => codexIsSetUp)
  const caller = await world.aPersonOpens(host, 'moss')
  const closes: (() => Promise<void>)[] = []
  try {
    const toolset = Reflect.get(host, 'agentToolsForSession').call(host, caller) as AgentToolset
    const wire = await rawMcpWire(toolset, 'give_work', closes)
    const roster = await rawMcpWire(toolset, 'list_profiles', closes)
    const description = async () => {
      const { result } = await wire.list()
      const give = result?.tools?.find((one) => one.name === 'give_work')
      const properties = give?.inputSchema['properties'] as
        Record<string, { description?: string }> | undefined
      return properties?.['connectionId']?.description
    }
    const initial = await roster.call({})
    expect(initial.result?.content?.[0]?.text).toContain(
      'Connections you can use: subscription (claude:sign-in, Claude, you run on it).',
    )

    codexIsSetUp = true
    addConnection('claude-a', 'claude', 'Fern team key')
    addConnection('codex-a', 'codex', 'Harbor team key')
    const refused = await wire.call({
      profile: 'fern',
      to: 'new',
      conversation_title: 'Fictional job',
      title: 'Fictional refusal proof',
      brief: 'Return a fictional result.',
      definition_of_done: 'The result is recorded.',
      connectionId: 'fictional-missing',
      model: 'fake-claude-a',
    })
    expect(JSON.stringify(refused.result)).toContain(choices())
    expect((await roster.call({})).result?.content?.[0]?.text).toContain(choices())
    const create = await rawMcpWire(toolset, 'create_agent', closes)
    const service = await create.call({
      profile_slug: 'heron',
      kind: 'service',
      connectionId: 'fictional-missing',
      model: 'fake-claude-a',
    })
    expect(JSON.stringify(service.result)).toContain(choices())
    expect(await description()).toContain('Call list_profiles for current connections.')
    expect(await description()).not.toContain('claude:sign-in')
    // Only a list the app has read shows: the subscription's was, the others' have not been.
    const listed = await wholeAnswerOn(toolset, 'list_profiles')
    expect(listed.structured['connections']).toEqual([
      {
        id: 'claude:sign-in',
        name: 'subscription',
        provider: 'claude',
        needs_attention: false,
        you_run_on_it: true,
        models: ['fake-claude-a', 'fake-claude-b'],
        model_names: ['Fake claude A', 'Fake claude B'],
      },
      { id: 'claude-a', name: 'Fern team key', provider: 'claude', needs_attention: false },
      { id: 'codex:sign-in', name: 'ChatGPT', provider: 'codex', needs_attention: false },
      { id: 'codex-a', name: 'Harbor team key', provider: 'codex', needs_attention: false },
    ])
    expect(listed.text).toContain(
      'Models, as last read: subscription (claude:sign-in): fake-claude-a, fake-claude-b.',
    )
  } finally {
    await Promise.all(closes.map((close) => close()))
  }
})

for (const [label, connectionId] of [
  ['unknown', 'fictional-missing'],
  ['removed, by its id', 'claude-gone'],
  ['removed, by its new name', 'Old key (removed)'],
  ['renamed, by its old name', 'Fern team key'],
] as const) {
  it(`a give naming a connection that is ${label} is refused with the choices`, async () => {
    const { give } = await aWorld()
    const renamed = label.startsWith('renamed')
    if (renamed)
      world.db
        .prepare("UPDATE provider_connection SET name='Fern renamed key' WHERE id='claude-a'")
        .run()
    const before = dispatchState(world)
    const given = await give({ connectionId, model: 'fake-claude-a' })
    expect(given.structured).toMatchObject({ outcome: 'refused', rail: 'malformed-request' })
    expect(problem(given)).toBe(
      `The selected connection is unavailable. ${choices(renamed ? 'Fern renamed key' : undefined)}`,
    )
    expect(dispatchState(world)).toEqual(before)
    expect(world.startedAs).not.toContain('fern')
  })
}

it('a give naming a provider and another provider’s connection says so', async () => {
  const { give } = await aWorld()
  const before = dispatchState(world)
  const given = await give({ provider: 'claude', connectionId: 'codex-a', model: 'fake-claude-a' })
  expect(problem(given)).toBe(
    `This connection belongs to Codex; the request named Claude. ${choices()}`,
  )
  expect(dispatchState(world)).toEqual(before)
})

it('a give naming a connection that was removed is refused, and burns no label', async () => {
  const { give } = await aWorld()
  world.db
    .prepare(
      "UPDATE provider_connection SET enabled=0, name='Fern team key (removed)' WHERE id='claude-a'",
    )
    .run()
  const before = dispatchState(world)
  const refused = await give({ connectionId: 'claude-a', model: 'fake-claude-a' })
  expect(refused.structured).toMatchObject({ outcome: 'refused', rail: 'malformed-request' })
  expect(problem(refused)).toContain(
    'The selected connection is unavailable. Connections you can use: ',
  )
  expect(problem(refused)).toContain('subscription (claude:sign-in, Claude, you run on it)')
  expect(dispatchState(world)).toEqual(before)
  expect(world.startedAs).not.toContain('fern')
  const next = await give({ connectionId: 'claude:sign-in', model: 'fake-claude-a' })
  expect(next.structured).toMatchObject({ outcome: 'ok', label: 'W1.1' })
})

it('a name two providers share still means the connection of the agent’s own provider', async () => {
  world.anAgent('fern', 'normal', 'claude')
  world.anAgent('moss', 'nothing kept')
  addConnection('claude-shared', 'claude', 'Shared endpoint')
  addConnection('codex-shared', 'codex', 'Shared endpoint')
  const host = aHost()
  const caller = await world.aPersonOpens(host, 'moss')
  const given = await callAs(host, caller, 'give_work', {
    profile: 'fern',
    to: 'new',
    conversation_title: 'Fictional job',
    title: 'Fictional shared name',
    brief: 'Return a fictional result.',
    definition_of_done: 'The result is recorded.',
    connectionId: 'Shared endpoint',
    model: 'fake-claude-a',
  })
  expect(given.structured).toMatchObject({ outcome: 'ok' })
  expect(world.store.connectionOf(String(given.structured['agent']))).toBe('claude-shared')
})
