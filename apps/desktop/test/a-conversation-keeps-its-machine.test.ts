import { afterEach, expect, it, vi } from 'vitest'
import type { ProviderConnection } from '@brobot2/shared'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { RuntimeHost } from './helpers/test-host'
import { aServiceWorld } from './helpers/a-service-world'
import { aDoor, aSignInRecord, withADoor } from './helpers/a-door'
import { fixtureProviderConfig, neutralHostDeps } from './lib/host-fixture'
import { modelPickerSection } from '../src/renderer/src/lib/model-picker-section'
import type { ModelLists } from '../src/renderer/src/lib/model-lists'

const local = aSignInRecord('codex')
const key: ProviderConnection = {
  ...local,
  id: 'local-key',
  name: 'Fern key',
  authMethod: 'api-key',
  credentialSource: 'provider-api-key',
}
const server: ProviderConnection = {
  ...local,
  id: 'server-one',
  name: 'Fir box',
  sshHost: 'build-box',
}
const otherServer: ProviderConnection = {
  ...server,
  id: 'server-two',
  name: 'Fir other connection',
}
const records = [local, key, server, otherServer]
const opened: { host: RuntimeHost; world: ReturnType<typeof aServiceWorld> }[] = []

afterEach(async () => {
  for (const { host, world } of opened.splice(0)) {
    await host.closeAll()
    await world.cleanUp()
  }
})

function fixture(connection: ProviderConnection) {
  const world = aServiceWorld()
  world.anAgent('fern', 'normal', 'codex')
  for (const row of records.filter((one) => one.id !== local.id)) {
    world.db
      .prepare(
        'INSERT INTO provider_connection(id, provider, name, auth_method, credential_source, ssh_host) VALUES(?,?,?,?,?,?)',
      )
      .run(
        row.id,
        row.provider,
        row.name,
        row.authMethod,
        row.credentialSource,
        row.sshHost ?? null,
      )
  }
  const modelReads = vi.fn(async () => [
    {
      id: 'fictional-small',
      label: 'Small',
      isDefault: true as const,
      efforts: [{ id: 'low', label: 'Low' }],
      defaultEffort: 'low',
    },
  ])
  const ready = {
    offered: true,
    auth: { state: 'usable' as const, login: 'account' as const, expiresAt: null },
  }
  const door = aDoor(() => world.folder, records, {
    ownStanding: async () => ready,
    // Each server answered ready when it was last checked.
    lastServerStanding: () => ready,
    launch: async () => {
      const runtime = new FakeRuntime('codex')
      runtime.listModels = modelReads
      return { runtime, folder: world.folder, revision: 0 }
    },
  })
  const host = new RuntimeHost(
    withADoor({
      ...neutralHostDeps(() => world.folder),
      store: world.store,
      door,
      providerHomePath: () => world.folder,
      newSessionId: () => 'not-started',
      resolveCwd: () => world.folder,
      readProviderConfig: fixtureProviderConfig,
    }),
  )
  opened.push({ host, world })
  world.store.create({
    id: 'conversation',
    provider: 'codex',
    profileId: 'fern',
    cwd: connection.sshHost ? '/srv/work' : world.folder,
    model: 'fictional-small',
    approvalMode: 'ask',
    connectionId: connection.id,
  })
  return { host, world, modelReads }
}

for (const [from, to] of [
  [local, server],
  [server, local],
  [server, otherServer],
] as const) {
  it(`keeps ${from.id} from becoming ${to.id} before reading a model or writing a pick`, async () => {
    const { host, world, modelReads } = fixture(from)
    const before = world.store.whatItRunsOn('conversation')
    await expect(
      host.setSessionSetting(
        'conversation',
        {
          kind: 'model',
          model: 'fictional-small',
          connectionId: to.id,
        },
        world.window,
      ),
    ).rejects.toThrow('That conversation stays on its machine.')
    expect(modelReads).not.toHaveBeenCalled()
    expect(world.store.whatItRunsOn('conversation')).toEqual(before)
    expect(world.store.connectionOf('conversation')).toBe(from.id)
  })
}

it('keeps local connection changes available', async () => {
  const { host, world } = fixture(local)
  await host.setSessionSetting(
    'conversation',
    {
      kind: 'model',
      model: 'fictional-small',
      connectionId: key.id,
    },
    world.window,
  )
  expect(world.store.connectionOf('conversation')).toBe(key.id)
})

for (const [from, expected] of [
  [local, [local.id, key.id]],
  [server, [server.id]],
] as const) {
  it(`supplies the existing picker only the connections a ${from.id} conversation can use`, async () => {
    const { host } = fixture(from)
    const choices = await host.providerLaunchChoices('codex', 'fern', from.id)
    const allowed = choices.conversationConnections
    expect(allowed?.map((row) => row.id)).toEqual(expected)
    // A new conversation still sees both machines through the same catalogue read.
    expect(choices.connections?.map((row) => row.id)).toEqual(records.map((row) => row.id))
    const lists: Pick<ModelLists, 'held' | 'choices'> = {
      held: () => ({ state: 'answered', list: choices.list, connections: choices.connections }),
      choices: () => choices,
    }
    const section = modelPickerSection(
      lists,
      'codex',
      'fern',
      true,
      null,
      'Codex',
      from.id,
      from.id,
      from.id,
    )
    expect(section.connections.map((row) => row.id)).toEqual(expected)
    const launch = modelPickerSection(lists, 'codex', 'fern', true, null, 'Codex', from.id, from.id)
    expect(launch.connections.map((row) => row.id)).toEqual(records.map((row) => row.id))
  })
}

it('waits for the conversation choices instead of showing general launch connections', async () => {
  const { host } = fixture(server)
  const launchChoices = await host.providerLaunchChoices('codex', 'fern')
  const lists: Pick<ModelLists, 'held' | 'choices'> = {
    held: (...args) =>
      args[2] === undefined
        ? { state: 'answered', list: launchChoices.list, connections: launchChoices.connections }
        : { state: 'asking' },
    choices: () => null,
  }
  const section = modelPickerSection(
    lists,
    'codex',
    'fern',
    null,
    null,
    'Codex',
    server.id,
    server.id,
    server.id,
  )
  expect(section.connections).toEqual([])
})
