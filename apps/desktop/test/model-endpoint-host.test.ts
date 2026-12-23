import { describe, expect, it, vi } from 'vitest'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { AuthState } from '@brobot2/runtime'
import type { ProviderConnection } from '@brobot2/shared'
import { createConnections } from '../src/main/connections'
import { registeredKinds } from '../src/main/connections/kinds'
import { listProviderConnections, resolveProviderConnection } from '../src/main/connections/records'
import { ApiKeys } from '../src/main/connections/secrets'
import type { ProviderAuthOps } from '../src/main/providers'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { aDoor, withADoor } from './helpers/a-door'
import { closeAfterEach } from './helpers/a-fern-codex-world'
import { aServiceWorld } from './helpers/a-service-world'
import { RuntimeHost } from './helpers/test-host'
import { fixtureProviderConfig, neutralHostDeps } from './lib/host-fixture'

const provider = 'opencode'
const READY: AuthState = { state: 'usable', login: 'none', expiresAt: null }
const localKind = 'opencode-local'
let world: ReturnType<typeof aServiceWorld> | undefined
let host: RuntimeHost | undefined
closeAfterEach(() => ({ world, host }))

async function setup(check: (id: string) => Promise<AuthState> = async () => READY) {
  const opened = aServiceWorld()
  world = opened
  const { db, folder, store, window } = opened
  opened.anAgent('fern', 'normal', provider)
  const apiKeys = await ApiKeys.open(folder)
  const kinds = registeredKinds({ claude: {}, codex: { paths: {} as never } })
  const connections = createConnections({ db, apiKeys, kinds })
  const recorded = () => listProviderConnections(db, provider)
  const native = new FakeProviderSessions()
  const prepared: ProviderConnection[] = []
  /** The models the server has now. */
  const served = ['fictional-small']
  const moved: unknown[] = []
  let serial = 0
  const running = new RuntimeHost(
    withADoor({
      ...neutralHostDeps(() => folder),
      store,
      resolveCwd: () => folder,
      providerHomePath: () => folder,
      readProviderConfig: fixtureProviderConfig,
      providersMoved: (message) => moved.push(message),
      listProfiles: () => ['brobot', 'fern'],
      newSessionId: () => `fictional-endpoint-${++serial}`,
      door: aDoor(() => folder, [], {
        chosen: (asked, connectionId) =>
          resolveProviderConnection(db, { provider: asked, connectionId, keySaved: false }),
        recorded,
        connections: {
          ...connections,
          list: (asked) =>
            asked === undefined || asked === provider ? connections.list(provider) : [],
        },
        keys: connections.keys,
        programLogin: {
          check: (...[, , , { id }]: Parameters<ProviderAuthOps['check']>) => check(id),
          probe: async () => READY,
        } as never,
        launch: async (id) => {
          prepared.push(
            resolveProviderConnection(db, { provider, connectionId: id, keySaved: false }),
          )
          return {
            folder,
            runtime: Object.assign(new FakeRuntime(provider, { sessions: native }), {
              listModels: async () => served.map((id) => ({ id, label: id })),
            }),
            revision: connections.revision(provider, id),
          }
        },
      }),
    }),
  )
  host = running
  return {
    host: running,
    db,
    prepared,
    served,
    moved,
    window,
    run: (command: Record<string, unknown>) => executeRuntimeCommand(running, window, command),
  }
}

it('answers the Providers key read before its first endpoint has been added', async () => {
  const { run } = await setup()
  await expect(run({ kind: 'apiKeyStatus', provider })).resolves.toEqual({
    provider,
    set: false,
    setAt: null,
    inUse: false,
  })
})

it('reopens only the conversation whose model URL changed', async () => {
  const { host: running, prepared, run, window } = await setup()
  const firstUrl = 'http://127.0.0.1:11434/v1'
  const nextUrl = 'http://127.0.0.1:12434/v1'
  const otherUrl = 'http://127.0.0.1:13434/v1'

  async function started(name: string, baseUrl: string) {
    const { connection } = (await run({
      kind: 'addProviderConnection',
      provider,
      kindId: localKind,
      name,
      fields: { baseUrl },
    })) as { connection: ProviderConnection }
    const { sessionId } = await running.createSession(
      { provider, profileId: 'fern', connectionId: connection.id, model: 'fictional-small' },
      window,
    )
    return { connection, sessionId }
  }

  const first = await started('Fictional first endpoint', firstUrl)
  const other = await started('Fictional other endpoint', otherUrl)
  const otherLaunches = () => prepared.filter(({ id }) => id === other.connection.id)
  const initialOtherLaunchCount = otherLaunches().length
  await run({
    kind: 'updateProviderConnection',
    provider,
    connectionId: first.connection.id,
    name: first.connection.name,
    description: null,
    fields: { baseUrl: nextUrl },
  })
  await running.send(other.sessionId, 'Continue on the other endpoint.', window)
  await running.send(first.sessionId, 'Continue on the updated endpoint.', window)
  await vi.waitFor(() => {
    const reopened = window.messages.filter(({ event }) => event.type === 'reopened')
    expect(reopened.map(({ sessionId }) => sessionId)).toEqual([first.sessionId])
  })
  expect(
    prepared.filter(({ id }) => id === first.connection.id).map((row) => row.baseUrl),
  ).toContain(nextUrl)
  expect(otherLaunches()).toHaveLength(initialOtherLaunchCount)
})

describe('two connections with a server of their own', () => {
  const OFF: AuthState = { state: 'unknown', reason: 'Fictional.', server: 'cannot-connect' }

  async function two(second: () => Promise<AuthState>) {
    let other = ''
    const world = await setup((id) => (id === other ? second() : Promise.resolve(READY)))
    const add = async (name: string, port: number) =>
      (
        (await world.run({
          kind: 'addProviderConnection',
          provider,
          kindId: localKind,
          name,
          fields: { baseUrl: `http://127.0.0.1:${port}/v1` },
        })) as { connection: ProviderConnection }
      ).connection.id
    const awake = await add('Fictional awake endpoint', 11434)
    other = await add('Fictional other endpoint', 12434)
    const standings = async (read: string) => {
      const { connections } = await world.host.providerLaunchChoices(provider, 'fern', read)
      return [awake, other].map((id) => connections!.find((one) => one.id === id)?.auth?.state)
    }
    return { ...world, awake, other, standings }
  }

  it('offers the one that works when the one being read is off', async () => {
    const { other, standings } = await two(async () => OFF)
    expect(await standings(other)).toEqual(['usable', 'unknown'])
  })

  it('waits for a silent one only until its first answer', async () => {
    let answer: (auth: AuthState) => void = () => {}
    const second = vi
      .fn<() => Promise<AuthState>>()
      .mockResolvedValueOnce(OFF)
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      .mockResolvedValue(READY)
    const { awake, moved, standings } = await two(second)
    expect(await standings(awake)).toEqual(['usable', 'unknown'])
    moved.length = 0
    expect(await standings(awake)).toEqual(['usable', 'unknown'])
    expect(moved).toEqual([])

    answer(READY)
    await vi.waitFor(() => expect(moved).toEqual([{ what: 'models', provider }]))
    expect(await standings(awake)).toEqual(['usable', 'usable'])
  })
})

it('lists a model downloaded meanwhile once the connection is checked again', async () => {
  const { host: running, run, served, moved } = await setup()
  const { connection } = (await run({
    kind: 'addProviderConnection',
    provider,
    kindId: localKind,
    name: 'Fictional endpoint',
    fields: { baseUrl: 'http://127.0.0.1:11434/v1' },
  })) as { connection: ProviderConnection }
  const listed = async () =>
    (await running.modelList(provider, 'fern', connection.id)).models.map(({ id }) => id)
  expect(await listed()).toEqual(['fictional-small'])
  served.push('fictional-large')
  expect(await listed()).toEqual(['fictional-small'])

  moved.length = 0
  await running.checkProviderAuth(provider, 'fern', true, connection.id)
  expect(moved).toContainEqual({ what: 'models', provider })
  expect(await listed()).toEqual(['fictional-small', 'fictional-large'])
})

describe('a new OpenCode conversation names its connection and its model', () => {
  type World = Awaited<ReturnType<typeof setup>>
  const sessionRows = ({ db }: Pick<World, 'db'>) =>
    db.prepare('SELECT connection_id, model FROM provider_session').all()

  async function aConnection({ run }: Pick<World, 'run'>, name: string, port: number) {
    const { connection } = (await run({
      kind: 'addProviderConnection',
      provider,
      kindId: localKind,
      name,
      fields: { baseUrl: `http://127.0.0.1:${port}/v1` },
    })) as { connection: ProviderConnection }
    return connection
  }

  it.each([
    ['neither', {}],
    ['no connection', { model: 'fictional-small' }],
    ['no model', { connection: true }],
  ] as const)('refuses a start with %s before preparing it', async (_left, left) => {
    const world = await setup()
    const { host: running, prepared, window } = world
    const connection =
      'connection' in left ? await aConnection(world, 'Fictional endpoint', 11434) : undefined
    running.theGiveIsAsWritten = true
    prepared.length = 0

    await expect(
      running.createSession(
        {
          provider,
          profileId: 'fern',
          ...('model' in left && { model: left.model }),
          ...(connection && { connectionId: connection.id }),
        },
        window,
      ),
    ).rejects.toThrow(/names its connection and its model.*no conversation was made/i)

    expect(prepared).toEqual([])
    expect(sessionRows(world)).toEqual([])
  })

  it('keeps the selected connection and the named model when it names both', async () => {
    const world = await setup()
    const { host: running, prepared, window } = world
    const first = await aConnection(world, 'Fictional first endpoint', 11434)
    const second = await aConnection(world, 'Fictional second endpoint', 12434)
    running.theGiveIsAsWritten = true
    prepared.length = 0

    await running.createSession(
      { provider, profileId: 'fern', connectionId: second.id, model: 'fictional-large' },
      window,
    )

    expect(new Set(prepared.map(({ id }) => id))).toEqual(new Set([second.id]))
    expect(prepared.map(({ id }) => id)).not.toContain(first.id)
    expect(sessionRows(world)).toEqual([{ connection_id: second.id, model: 'fictional-large' }])
  })
})
