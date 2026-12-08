import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { listProviderConnections, resolveProviderConnection } from '../src/main/connections/records'
import { claudeAuth } from '../src/main/connections/claude/by-connection'
import { codexAuth } from '../src/main/connections/codex/by-connection'
import type { RuntimeHostDeps } from '../src/main/runtime/runtime-host'
import { offersFixture } from '../look/fixtures/connection-reads'
import { statusSaid } from '../src/renderer/src/lib/connection-kinds'
import { providerStanding } from '../src/renderer/src/lib/provider-row'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { withADoor, type DoorPieces, type TestKeys } from './helpers/a-door'

let world: AServiceWorld
beforeEach(() => {
  world = aServiceWorld()
})
afterEach(async () => world.cleanUp())

const paths = {
  managedRoot: '/fictional/homes',
  defaultProfile: 'fern',
  homeOf: (profile: string) => `/fictional/homes/${profile}`,
  profiles: () => ['fern'],
  assertMayOpen: () => {},
}

/** The host over the providers' own checks, with a made-up key saved or not. */
function fixture(provider: Provider, saved: boolean) {
  world.anAgent('fern', 'normal', provider)
  const host = world.aHost()
  const deps = Reflect.get(host, 'deps') as RuntimeHostDeps
  const listConnections = () => listProviderConnections(world.db, provider)
  const connectionFor: DoorPieces['connectionFor'] = (name, connectionId) =>
    resolveProviderConnection(world.db, {
      provider: name,
      connectionId,
      keySaved: true,
      signInHeld: () => false,
    })
  const key = { provider, set: saved, inUse: saved, setAt: saved ? 1 : null }
  // The saved keys and the provider's key check, which a case may change after the door is built.
  const apiKeys: TestKeys = { status: () => key, refreshStatus: async () => key }
  const asked = { check: undefined as DoorPieces['askTheProvider'] }
  deps.door = withADoor({
    ...deps,
    door: undefined,
    apiKeys,
    askTheProvider: (name, secret) => asked.check!(name, secret),
    listConnections,
    connectionFor,
  }).door
  const ops =
    provider === 'claude'
      ? claudeAuth(paths, { platform: 'linux' })
      : codexAuth(paths, { command: () => '/fictional/codex' })
  const check = vi.fn(ops.check)
  deps.door = {
    ...deps.door,
    programLogin: {
      ...deps.door.programLogin!,
      check: (_provider, profileId, signal, connection) => check(profileId, signal, connection),
    },
  }
  const checkKey = vi.spyOn(host, 'checkApiKey')
  return { host, key, apiKeys, asked, check, checkKey }
}

for (const provider of ['claude', 'codex'] as const) {
  it.each([false, true])(
    `${provider}: a saved key reads on the Providers page as running on it (a person's check: %s)`,
    async (probe) => {
      const f = fixture(provider, true)
      const auth = await f.host.checkProviderAuth(provider, 'fern', probe, `${provider}:api-key`)
      expect(auth).toEqual({ state: 'usable', login: 'api-key', expiresAt: null })
      const facts = { auth, key: f.key, version: null, atItsLimit: null }
      expect(providerStanding(facts)?.words).toBe('Ready')
      expect(statusSaid(offersFixture(true).attention, auth)).toBe('Ready')
      expect(f.check).not.toHaveBeenCalled()
      expect(f.checkKey).not.toHaveBeenCalled()
    },
  )

  it(`${provider}: an API-key connection with no key says one is needed`, async () => {
    const f = fixture(provider, false)
    const auth = await f.host.checkProviderAuth(provider, 'fern', false, `${provider}:api-key`)
    expect(auth).toEqual({ state: 'absent', reason: 'Save an API key.' })
    expect(providerStanding({ auth, key: f.key, version: null, atItsLimit: null })?.words).toBe(
      'Needs setup',
    )
    expect(f.checkKey).not.toHaveBeenCalled()
  })
}

for (const provider of ['claude', 'codex'] as const) {
  it.each([false, true])(
    `${provider}: with only a key, a check that names no connection answers for the key (a sign-in here: %s)`,
    async (signedIn) => {
      const f = fixture(provider, true)
      const deps = Reflect.get(f.host, 'deps') as RuntimeHostDeps
      const { programLogin } = deps.door
      const chosen = withADoor({
        ...deps,
        door: undefined,
        apiKeys: f.apiKeys,
        listConnections: () => listProviderConnections(world.db, provider),
        connectionFor: (name, connectionId) =>
          resolveProviderConnection(world.db, {
            provider: name,
            connectionId,
            keySaved: true,
            signInHeld: () => signedIn,
          }),
      }).door
      deps.door = { ...chosen, ...(programLogin === undefined ? {} : { programLogin }) }
      // What a provider answers from a home with no login in it, as a key-only person's is.
      f.check.mockResolvedValue({ state: 'absent', reason: 'No fictional login.' })
      const auth = await f.host.checkProviderAuth(provider, 'fern')
      if (signedIn) {
        // The sign-in is what a new conversation runs on, so it is what is asked.
        expect(auth.state).toBe('absent')
        expect(f.check).toHaveBeenCalledOnce()
        return
      }
      expect(auth).toEqual({ state: 'usable', login: 'api-key', expiresAt: null })
      expect(f.check).not.toHaveBeenCalled()
    },
  )
}

for (const provider of ['claude', 'codex'] as const) {
  it.each([false, true])(
    `${provider}: after a key check that works, nothing says the check failed (refused for billing first: %s)`,
    async (refusedFirst) => {
      const f = fixture(provider, true)
      f.apiKeys.current = async () => ({ key: 'made-up-key', setAt: 1 })
      let paying = !refusedFirst
      // A stand-in for the provider: nothing leaves this process.
      f.asked.check = async () =>
        paying
          ? { ok: true, answeredARequest: true }
          : { ok: false, reason: 'Fictional account cannot pay.', cannotPay: true }
      f.checkKey.mockRestore()
      const page = async () => {
        const auth = await f.host.checkProviderAuth(provider, 'fern', false, `${provider}:api-key`)
        const key = await f.host.apiKeyStatus(provider)
        const facts = { auth, key, version: null, atItsLimit: null }
        return [providerStanding(facts)?.words, statusSaid(offersFixture(true).attention, auth)]
      }
      if (refusedFirst) {
        await f.host.checkApiKey(provider)
        expect((await page())[0]).toBe('Needs setup')
        paying = true
      }
      expect(await f.host.checkApiKey(provider)).toMatchObject({ ok: true })
      expect(await page()).toEqual(['Ready', 'Ready'])
    },
  )
}

for (const provider of ['claude', 'codex'] as const) {
  it.each([undefined, `${provider}:api-key`])(
    `${provider}: one launch-choices reply judges the key once and reads its status twice (asked: %s)`,
    async (asked) => {
      const f = fixture(provider, true)
      const refreshStatus = vi.fn(async () => f.key)
      f.apiKeys.refreshStatus = refreshStatus
      vi.spyOn(f.host, 'modelList').mockResolvedValue({
        provider,
        models: [],
        lastPicked: null,
        startsOn: null,
        standIn: null,
        notAsked: null,
      })
      const choices = await f.host.providerLaunchChoices(provider, 'fern', asked)
      expect(choices).toMatchObject({ ready: true, defaultConnectionId: `${provider}:api-key` })
      expect(choices.connections?.find((row) => row.id === `${provider}:api-key`)?.auth).toEqual({
        state: 'usable',
        login: 'api-key',
        expiresAt: null,
      })
      // One read to judge the connection and one to decide which rows are offered.
      expect(refreshStatus).toHaveBeenCalledTimes(2)
    },
  )
}

/** The picker over a door whose unnamed choice follows `chooses`, with no model list read. */
function aPickerThatMoves(
  provider: Provider,
  chooses: { keySaved(): boolean; signInHeld(): boolean },
) {
  const f = fixture(provider, true)
  const deps = Reflect.get(f.host, 'deps') as RuntimeHostDeps
  const connectionFor: DoorPieces['connectionFor'] = (name, connectionId) =>
    resolveProviderConnection(world.db, {
      provider: name,
      connectionId,
      keySaved: chooses.keySaved(),
      signInHeld: chooses.signInHeld,
    })
  const listConnections = () => listProviderConnections(world.db, provider)
  const { programLogin } = deps.door
  const moving = withADoor({ ...deps, apiKeys: f.apiKeys, listConnections, connectionFor }).door
  deps.door = { ...moving, ...(programLogin === undefined ? {} : { programLogin }) }
  vi.spyOn(f.host, 'modelList').mockResolvedValue({
    provider,
    models: [],
    lastPicked: null,
    startsOn: null,
    standIn: null,
    notAsked: null,
  })
  return f
}

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: a sign-in that ends while it is being checked does not give its answer to the key`, async () => {
    let signedIn = true
    const f = aPickerThatMoves(provider, {
      keySaved: () => true,
      signInHeld: () => signedIn,
    })
    f.check.mockImplementation(async () => {
      signedIn = false
      return { state: 'absent', reason: 'Fictional sign-in ended.' }
    })
    const choices = await f.host.providerLaunchChoices(provider, 'fern')
    expect(choices).toMatchObject({ ready: false, reason: 'Fictional sign-in ended.' })
    expect(choices.connections?.find((row) => row.id === `${provider}:api-key`)?.auth).toEqual({
      state: 'usable',
      login: 'api-key',
      expiresAt: null,
    })
  })
}

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: a default that moves while it is being checked does not lend the key's answer to the sign-in`, async () => {
    let onTheKey = true
    const f = aPickerThatMoves(provider, {
      keySaved: () => onTheKey,
      signInHeld: () => !onTheKey,
    })
    // The key is removed while the check waits for its saved status.
    const refreshStatus = vi.fn(async () => {
      onTheKey = false
      return f.key
    })
    f.apiKeys.refreshStatus = refreshStatus
    const account = { state: 'usable', login: 'account', expiresAt: null } as const
    f.check.mockImplementation(async () => account)
    const choices = await f.host.providerLaunchChoices(provider, 'fern')
    expect(choices.connections?.find((row) => row.id === `${provider}:sign-in`)?.auth).toEqual(
      account,
    )
  })
}

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: a sign-in that appears while the key is read does not take the key's answer`, async () => {
    let signedIn = false
    const f = aPickerThatMoves(provider, {
      keySaved: () => true,
      signInHeld: () => signedIn,
    })
    const refreshStatus = vi.fn(async () => {
      signedIn = true
      return f.key
    })
    f.apiKeys.refreshStatus = refreshStatus
    f.check.mockImplementation(async () => ({
      state: 'absent',
      reason: 'Fictional sign-in answer.',
    }))
    const choices = await f.host.providerLaunchChoices(provider, 'fern')
    const row = choices.connections?.find((one) => one.id === `${provider}:sign-in`)
    expect(row?.auth).not.toMatchObject({ login: 'api-key' })
  })
}

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: a gesture that names no connection means the sign-in, whichever kind is listed first`, async () => {
    const f = fixture(provider, true)
    const deps = Reflect.get(f.host, 'deps') as RuntimeHostDeps
    const reprovision = vi.fn(() => 'replaced' as const)
    const kind = (name: string, secret: boolean) => ({
      id: `${provider}-${name}`,
      label: name,
      fields: secret ? [{ name: 'key', label: 'API key', secret: true }] : [],
      signIn: !secret,
      connectionId: `${provider}:${name}`,
      ...offersFixture(secret),
    })
    deps.door = {
      ...deps.door,
      connections: {
        ...deps.door.connections,
        kinds: () => [kind('api-key', true), kind('sign-in', false)],
      },
      programLogin: {
        ...deps.door.programLogin!,
        credentialHome: () => paths.homeOf('fern'),
        reprovision,
      },
    }

    await f.host.reprovisionProviderAuth(provider, 'fern')

    expect(reprovision.mock.calls[0]?.at(-1)).toMatchObject({ id: `${provider}:sign-in` })
  })
}
