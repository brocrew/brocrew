import { afterEach, beforeEach, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import {
  listProviderConnections,
  removedProviderConnection,
  resolveProviderConnection,
} from '../src/main/connections/records'
import type { RuntimeHostDeps } from '../src/main/runtime/runtime-host'
import { aServiceWorld, callAs, type AServiceWorld } from './helpers/a-service-world'
import { withADoor } from './helpers/a-door'
import { dispatchState } from './helpers/dispatch-state'

/**
 * A give that names a connection, or leans on its agent's saved one, is refused in the words
 * create_agent refuses with: the choices as `name (id), provider`, and which provider a connection
 * belongs to when it is another's. Made-up names only.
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
function aHost() {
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
          .filter((row) => !row.id.endsWith(':api-key'))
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
  const create = (more: Record<string, unknown>) =>
    callAs(host, caller, 'create_agent', {
      profile_slug: 'minted',
      rules: 'Fictional rules.',
      ...more,
    })
  return { host, give, create }
}

const problem = (answer: { structured: Record<string, unknown> }): string =>
  (answer.structured['detail'] as { problems: string[] }).problems[0] ?? ''

const choices = (claudeKey = 'Fern team key') =>
  `Connections you can use: subscription (claude:sign-in), Claude · ${claudeKey} (claude-a), Claude · ChatGPT (codex:sign-in), Codex · Harbor team key (codex-a), Codex.`

for (const [label, connectionId] of [
  ['unknown', 'fictional-missing'],
  ['removed, by its id', 'claude-gone'],
  ['removed, by its new name', 'Old key (removed)'],
  ['renamed, by its old name', 'Fern team key'],
] as const) {
  it(`a give naming a connection that is ${label} is refused with the choices, as create_agent refuses it`, async () => {
    const { give, create } = await aWorld()
    const renamed = label.startsWith('renamed')
    if (renamed)
      world.db
        .prepare("UPDATE provider_connection SET name='Fern renamed key' WHERE id='claude-a'")
        .run()
    const before = dispatchState(world)
    const given = await give({ connectionId })
    expect(given.structured).toMatchObject({ outcome: 'refused', rail: 'malformed-request' })
    expect(problem(given)).toBe(
      `The selected connection is unavailable. ${choices(renamed ? 'Fern renamed key' : undefined)}`,
    )
    const made = await create({ provider: 'claude', connectionId })
    expect(String(made.structured['reason'])).toBe(`Not sent: ${problem(given)}`)
    expect(dispatchState(world)).toEqual(before)
    expect(world.startedAs).not.toContain('fern')
  })
}

it('a give naming another provider’s connection says so, as create_agent does', async () => {
  const { give, create } = await aWorld()
  const before = dispatchState(world)
  const given = await give({ connectionId: 'codex-a' })
  expect(problem(given)).toBe(
    `This connection belongs to Codex; the request named Claude. ${choices()}`,
  )
  const made = await create({ provider: 'claude', connectionId: 'codex-a' })
  expect(String(made.structured['reason'])).toBe(`Not sent: ${problem(given)}`)
  expect(dispatchState(world)).toEqual(before)
})

it('a give leaning on a saved default connection that was removed is refused, and burns no label', async () => {
  const { give } = await aWorld()
  world.store.setModelChoice('fern', {
    provider: 'claude',
    model: 'fake-claude-a',
    effort: null,
    connectionId: 'claude-a',
  })
  world.db
    .prepare(
      "UPDATE provider_connection SET enabled=0, name='Fern team key (removed)' WHERE id='claude-a'",
    )
    .run()
  const before = dispatchState(world)
  const refused = await give({})
  expect(refused.structured).toMatchObject({ outcome: 'refused', rail: 'malformed-request' })
  expect(problem(refused)).toContain(
    'The selected connection is unavailable. Connections you can use: ',
  )
  expect(problem(refused)).toContain('subscription (claude:sign-in), Claude')
  expect(dispatchState(world)).toEqual(before)
  expect(world.startedAs).not.toContain('fern')
  const next = await give({ connectionId: 'claude:sign-in' })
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
  })
  expect(given.structured).toMatchObject({ outcome: 'ok' })
  expect(world.store.connectionOf(String(given.structured['agent']))).toBe('claude-shared')
})
