import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import type { ApiKeyStatus } from '../src/shared/runtime-ipc'
import { listProviderConnections, resolveProviderConnection } from '../src/main/connections/records'
import { runtimeCommandSchema, executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHostDeps } from '../src/main/runtime/runtime-host'
import { RecordingSink } from './lib/host-fixture'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { withADoor, type DoorPieces } from './helpers/a-door'

let world: AServiceWorld
beforeEach(() => {
  world = aServiceWorld()
})
afterEach(async () => world.cleanUp())

function fixture(provider: Provider) {
  world.anAgent('fern', 'normal', provider)
  world.store.setModelChoice('fern', {
    provider,
    model: `fake-${provider}-a`,
    effort: 'medium',
    connectionId: `${provider}:sign-in`,
  })
  world.anAgent('moss', 'normal', provider)
  const host = world.aHost()
  const deps = Reflect.get(host, 'deps') as RuntimeHostDeps
  const listConnections: DoorPieces['listConnections'] = () =>
    (['claude', 'codex'] as const).flatMap((name) => listProviderConnections(world.db, name))
  const connectionFor: DoorPieces['connectionFor'] = (name, connectionId) =>
    resolveProviderConnection(world.db, {
      provider: name,
      connectionId,
      keySaved: true,
      signInHeld: () => signedIn,
    })
  // Whether a sign-in is here, so what a new conversation runs on beside a saved key.
  let signedIn = true
  const signInIs = (here: boolean) => {
    signedIn = here
  }
  // What is saved for this provider's key, as a case sets it.
  let saved: ApiKeyStatus = { provider, set: false, inUse: false, setAt: null }
  const apiKeys = {
    status: () => saved,
    refreshStatus: async () => saved,
    read: () => null,
    set: () => null,
    remove: () => false,
  }
  deps.door = withADoor({ ...deps, apiKeys, listConnections, connectionFor }).door
  const key = (status: Partial<ApiKeyStatus>) => {
    saved = { provider, set: true, inUse: true, setAt: 1, ...status }
  }
  const refused = (answer: 'unpaid' | 'rejected') =>
    deps.door.keys.refusals.note(`${provider}:api-key`, 1, answer, 2)
  const models = vi.spyOn(host, 'modelList').mockResolvedValue({
    provider,
    models: [],
    lastPicked: null,
    startsOn: null,
    standIn: null,
    notAsked: { ok: false, reason: 'no-profile' },
  })
  const auth = vi.spyOn(host, 'checkProviderAuth').mockResolvedValue({
    state: 'absent',
    reason: 'Fictional account not ready',
  })
  return { host, models, auth, key, refused, signInIs }
}

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: an agent's own connection stays offered when its check finds no sign-in`, async () => {
    const { host, auth } = fixture(provider)
    const choices = await host.providerLaunchChoices(provider, 'fern')
    expect(choices).toMatchObject({ ready: false, defaultConnectionId: `${provider}:sign-in` })
    expect(choices.connections?.map((row) => [row.id, row.auth])).toEqual([
      [`${provider}:sign-in`, await auth.mock.results[0]?.value],
    ])
    expect(host.sessionIds).toEqual([])
  })

  it(`${provider}: an unrecorded sign-in with no login is not offered`, async () => {
    const { host } = fixture(provider)
    const choices = await host.providerLaunchChoices(provider, 'moss')
    expect(choices).toMatchObject({ ready: false, connections: [] })
  })

  it(`${provider}: a conversation's recorded connection stays offered whatever is missing`, async () => {
    const { host } = fixture(provider)
    for (const method of ['sign-in', 'api-key']) {
      const choices = await host.providerLaunchChoices(provider, 'moss', `${provider}:${method}`)
      expect(choices.connections?.map((row) => row.id)).toEqual([`${provider}:${method}`])
    }
  })

  it.each([
    { signedIn: true, key: false, offered: ['sign-in'] },
    { signedIn: false, key: true, offered: ['api-key'] },
    { signedIn: true, key: true, offered: ['sign-in', 'api-key'] },
  ])(
    `${provider}: launch choices offer only the set-up connections (signed in $signedIn, key $key)`,
    async ({ signedIn, key: isSaved, offered }) => {
      const { host, auth, key } = fixture(provider)
      auth.mockImplementation(async () =>
        signedIn
          ? { state: 'usable', login: 'account', expiresAt: null }
          : { state: 'absent', reason: 'Fictional account not ready' },
      )
      if (isSaved) key({})
      for (const asked of [undefined, ...offered.map((method) => `${provider}:${method}`)]) {
        const choices = await host.providerLaunchChoices(provider, 'moss', asked)
        expect(choices.connections?.map((row) => row.id)).toEqual(
          offered.map((method) => `${provider}:${method}`),
        )
      }
    },
  )

  it.each([
    { signIn: { state: 'stale', reason: 'Fictional refusal' } },
    { signIn: { state: 'absent', reason: 'Fictional expiry', why: 'expired' } },
    { signIn: { state: 'unknown', reason: 'Fictional check' } },
  ] as const)(
    `${provider}: a failing connection stays offered with where it stands (sign-in $signIn.state)`,
    async ({ signIn }) => {
      const { host, auth, key, refused } = fixture(provider)
      auth.mockResolvedValue(signIn)
      key({})
      refused('unpaid')
      const choices = await host.providerLaunchChoices(provider, 'fern')
      expect(choices.connections?.map((row) => [row.id, row.auth])).toEqual([
        [`${provider}:sign-in`, signIn],
        [`${provider}:api-key`, { state: 'absent', reason: 'Add credit or replace the API key.' }],
      ])
    },
  )

  it.each([true, false])(
    `${provider}: an unnamed check answers only for what was the default when asked (a sign-in then: %s)`,
    async (signedInWhenAsked) => {
      const { host, auth, key, signInIs } = fixture(provider)
      key({})
      signInIs(signedInWhenAsked)
      const first = { state: 'unknown', reason: 'Fictional answer while asked.' } as const
      const later = { state: 'unknown', reason: 'Fictional answer for the sign-in.' } as const
      auth.mockResolvedValue(later)
      // The default moves while the unnamed check is awaited.
      auth.mockImplementationOnce(async () => {
        signInIs(!signedInWhenAsked)
        return first
      })
      const choices = await host.providerLaunchChoices(provider, 'moss')
      expect(choices.connections?.find((row) => row.id === `${provider}:sign-in`)?.auth).toEqual(
        signedInWhenAsked ? first : later,
      )
    },
  )

  it(`${provider}: a key the provider rejected stays offered as refused`, async () => {
    const { host, key, refused } = fixture(provider)
    key({})
    refused('rejected')
    const choices = await host.providerLaunchChoices(provider, 'moss', `${provider}:api-key`)
    expect(choices.connections?.map((row) => [row.id, row.auth])).toEqual([
      [`${provider}:api-key`, { state: 'stale', reason: 'Key refused.' }],
    ])
  })

  it(`${provider}: a sign-in catalogue does not make a missing key connection ready`, async () => {
    const { host, models, auth, key } = fixture(provider)
    const list = {
      provider,
      models: [],
      lastPicked: null,
      startsOn: null,
      standIn: null,
      notAsked: null,
    }
    models.mockResolvedValue(list)
    auth.mockResolvedValue({ state: 'usable', login: 'account', expiresAt: null })

    expect(await host.providerLaunchChoices(provider, 'fern', `${provider}:sign-in`)).toMatchObject(
      { list, ready: true },
    )
    expect(await host.providerLaunchChoices(provider, 'fern', `${provider}:api-key`)).toMatchObject(
      { list, ready: false, defaultConnectionId: `${provider}:api-key` },
    )

    key({
      inUse: false,
      setAt: null,
      readState: 'unreadable',
      unreadableReason: 'Fictional sealed key needs replacing.',
    })
    expect(await host.providerLaunchChoices(provider, 'fern', `${provider}:api-key`)).toMatchObject(
      { list, ready: false, reason: 'Fictional sealed key needs replacing.' },
    )

    key({})
    expect(await host.providerLaunchChoices(provider, 'fern', `${provider}:api-key`)).toMatchObject(
      { list, ready: true },
    )
  })

  it(`${provider}: an explicit not-ready named connection survives decoding and never falls back to another provider`, async () => {
    const { host, models, auth } = fixture(provider)
    world.db
      .prepare('UPDATE provider_connection SET name=? WHERE id=?')
      .run('Fern subscription', `${provider}:sign-in`)
    const other = provider === 'claude' ? 'codex' : 'claude'
    const command = runtimeCommandSchema.parse({
      kind: 'resolveProviderLaunch',
      profileId: 'fern',
      askedProvider: provider,
      askedConnectionId: 'Fern subscription',
      providers: [
        { provider, ready: false },
        { provider: other, ready: true },
      ],
    })
    expect(await executeRuntimeCommand(host, new RecordingSink('fern'), command)).toMatchObject({
      provider,
      pickerProvider: provider,
      connectionId: `${provider}:sign-in`,
      readiness: [
        { provider, ready: false },
        { provider: other, ready: true },
      ],
    })
    expect(models).not.toHaveBeenCalled()
    expect(auth).not.toHaveBeenCalled()
    expect(host.sessionIds).toEqual([])
  })

  it(`${provider}: resolving an agent default keeps its connection despite global compatibility choosing the API route`, () => {
    const { host, models, auth } = fixture(provider)
    const answer = host.resolveProviderLaunch({
      profileId: 'fern',
      askedProvider: null,
      providers: [{ provider, ready: true }],
    })
    expect(answer).toMatchObject({ provider, connectionId: `${provider}:sign-in` })
    expect(world.store.modelChoiceOf('fern')?.connectionId).toBe(`${provider}:sign-in`)
    expect(models).not.toHaveBeenCalled()
    expect(auth).not.toHaveBeenCalled()
  })
  it(`${provider}: an unavailable stored default reports its existing error instead of a fallback`, () => {
    const { host, models, auth } = fixture(provider)
    world.db
      .prepare('UPDATE provider_connection SET enabled=0 WHERE id=?')
      .run(`${provider}:sign-in`)
    expect(() =>
      host.resolveProviderLaunch({
        profileId: 'fern',
        askedProvider: null,
        providers: [{ provider, ready: true }],
      }),
    ).toThrow('The selected connection is unavailable')
    expect(models).not.toHaveBeenCalled()
    expect(auth).not.toHaveBeenCalled()
    expect(host.sessionIds).toEqual([])
  })

  it(`${provider}: an explicit route wins over an unavailable agent default`, async () => {
    const { host } = fixture(provider)
    world.db
      .prepare('UPDATE provider_connection SET enabled=0 WHERE id=?')
      .run(`${provider}:sign-in`)
    const command = runtimeCommandSchema.parse({
      kind: 'resolveProviderLaunch',
      profileId: 'fern',
      askedProvider: provider,
      askedConnectionId: `${provider}:api-key`,
      providers: [{ provider, ready: false }],
    })
    expect(await executeRuntimeCommand(host, new RecordingSink('fern'), command)).toMatchObject({
      provider,
      pickerProvider: provider,
      connectionId: `${provider}:api-key`,
    })
    expect(world.store.modelChoiceOf('fern')?.connectionId).toBe(`${provider}:sign-in`)
  })

  it(`${provider}: asking another provider ignores this agent's different-provider connection default`, () => {
    const { host } = fixture(provider)
    const other = provider === 'claude' ? 'codex' : 'claude'
    expect(
      host.resolveProviderLaunch({
        profileId: 'fern',
        askedProvider: other,
        providers: [{ provider: other, ready: true }],
      }),
    ).toMatchObject({ provider: other, connectionId: `${other}:sign-in` })
    expect(world.store.modelChoiceOf('fern')?.connectionId).toBe(`${provider}:sign-in`)
  })
}
