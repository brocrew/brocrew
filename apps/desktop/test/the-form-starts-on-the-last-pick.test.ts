import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../src/main/db/connection'
import type { SessionStore } from '../src/main/db/session-store'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { RuntimeHost, type RuntimeHostDeps } from '../src/main/runtime/runtime-host'
import { DEFAULT_CONVERSATION_PROVIDER, type Provider } from '@brobot2/shared'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { theFormStartsOn } from '../src/renderer/src/lib/model-lists'
import { DEFAULT_PROFILE_ID } from '../src/shared/runtime-ipc'
import {
  addProviderConnection,
  addServerConnection,
  listProviderConnections,
  resolveProviderConnection,
} from '../src/main/connections/records'
import { createModelLists } from './lib/model-lists-fixture'
import {
  aHostListingPerConnection,
  aPersonsWindow,
  openAScratchStore,
  removeAScratchStore,
  reopenAScratchStore,
} from './lib/a-host-listing-per-connection'
import { aPersonLaunched } from './lib/a-person-launched'

/**
 * The New conversation form starts on the connection and model a person last picked, read from the
 * shared store: the launch choices and the resolver both say so, and nothing else changes.
 */
const PLAN = { model: 'on-the-plan', effort: 'low' }
const KEY = { model: 'on-the-key', effort: 'low' }

describe('the form starts on the last pick', () => {
  let userData: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  /** Whether the program's own login is held, which a start with nothing named runs on. */
  let signedIn = true

  beforeEach(() => {
    signedIn = true
    const scratch = openAScratchStore('fictional-last-pick-')
    userData = scratch.userData
    db = scratch.db
    store = scratch.store
  })
  afterEach(async () => {
    await host.closeAll()
    removeAScratchStore(userData, db)
  })

  /** A host over the same store and keys, as after a restart. */
  async function aHost(keyListFails = false): Promise<void> {
    host = await aHostListingPerConnection(
      store,
      userData,
      {
        listConnections: () =>
          (['claude', 'codex'] as const).flatMap((name) => listProviderConnections(db, name)),
        connectionFor: (provider, connectionId) =>
          resolveProviderConnection(db, {
            provider,
            connectionId,
            keySaved: true,
            signInHeld: () => signedIn,
          }),
      },
      keyListFails,
    )
  }

  async function reload(): Promise<void> {
    await host.closeAll()
    await aHost()
  }

  /** A normal quit and start: the host closed, the database file opened again, a new host over it. */
  async function restart(keyListFails = false): Promise<void> {
    await host.closeAll()
    const reopened = reopenAScratchStore(userData, db)
    db = reopened.db
    store = reopened.store
    await aHost(keyListFails)
  }

  const read = () => host.providerLaunchChoices('claude', DEFAULT_PROFILE_ID)
  const resolved = () =>
    host.resolveProviderLaunch({
      askedProvider: 'claude',
      providers: [{ provider: 'claude', ready: true }],
    })

  it('a pick made on the key is what the next form starts on, after a reload', async () => {
    await aHost()
    await host.setApiKey('claude', 'fictional-key-not-real')
    store.aPersonPicked('claude:sign-in', PLAN, 1)
    store.aPersonPicked('claude:api-key', KEY, 2)
    await reload()

    const choices = await read()
    expect(choices.defaultConnectionId).toBe('claude:api-key')
    expect(choices.defaultModel).toEqual(KEY)
    expect((await resolved()).connectionId).toBe('claude:api-key')
  })

  it('a pick made through the host is the one the form starts on', async () => {
    await aHost()
    await host.setApiKey('claude', 'fictional-key-not-real')
    await aPersonLaunched(host, 'claude', DEFAULT_PROFILE_ID, KEY, 'claude:api-key')
    await reload()

    expect((await read()).defaultConnectionId).toBe('claude:api-key')
  })

  it('the newest pick wins, and another provider’s pick is not the form’s', async () => {
    await aHost()
    await host.setApiKey('claude', 'fictional-key-not-real')
    store.aPersonPicked('claude:api-key', KEY, 1)
    store.aPersonPicked('claude:sign-in', PLAN, 2)
    store.aPersonPicked('codex:sign-in', PLAN, 3)

    const choices = await read()
    expect(choices.defaultConnectionId).toBe('claude:sign-in')
    expect(choices.defaultModel).toEqual(PLAN)
    expect(choices.beforeFirstPick).not.toBe(true)
    expect((await resolved()).connectionId).toBe('claude:sign-in')
  })

  it('with no pick the form starts on the default connection, as it did', async () => {
    await aHost()
    await host.setApiKey('claude', 'fictional-key-not-real')

    expect((await read()).defaultConnectionId).toBe('claude:sign-in')
    expect((await resolved()).connectionId).toBe('claude:sign-in')
  })

  /** How the connection the form opens on stands, as the picker reads it. */
  const standing = (choices: Awaited<ReturnType<typeof read>>) =>
    choices.connections?.find((one) => one.id === choices.defaultConnectionId)?.auth?.state

  it('a pick that can be used is preselected as usable', async () => {
    await aHost()
    await host.setApiKey('claude', 'fictional-key-not-real')
    store.aPersonPicked('claude:sign-in', PLAN, 1)
    store.aPersonPicked('claude:api-key', KEY, 2)

    const choices = await read()
    expect(choices).toMatchObject({ defaultConnectionId: 'claude:api-key', ready: true })
    expect(standing(choices)).toBe('usable')
  })

  it('a deleted connection asks: no pick, not even the default connection’s own, is preselected', async () => {
    await aHost()
    await host.setApiKey('claude', 'fictional-key-not-real')
    await host.setApiKey('codex', 'fictional-key-not-real')
    store.aPersonPicked('claude:sign-in', PLAN, 1)
    store.aPersonPicked('codex:api-key', KEY, 2)
    store.aPersonPicked('claude:api-key', KEY, 3)
    store.aPersonPicked('fictional-removed-connection', KEY, 4)
    // The provider a form opens on with no pick stays, and the other one not being ready moves nothing.
    const other: Provider = DEFAULT_CONVERSATION_PROVIDER === 'claude' ? 'codex' : 'claude'
    const providers = [
      { provider: DEFAULT_CONVERSATION_PROVIDER, ready: true },
      { provider: other, ready: false },
    ]

    const choices = await read()
    expect(choices.beforeFirstPick).not.toBe(true)
    expect(choices.defaultConnectionId).toBe('claude:sign-in')
    expect(choices).toMatchObject({ defaultModel: null, defaultModelToSend: null })
    expect(choices.list).toMatchObject({ lastPicked: null, startsOn: null })
    // The provider is the one a form opens on with no pick, not the older codex pick's.
    expect(host.resolveProviderLaunch({ askedProvider: null, providers })).toMatchObject({
      provider: DEFAULT_CONVERSATION_PROVIDER,
      connectionId: `${DEFAULT_CONVERSATION_PROVIDER}:sign-in`,
    })
    // The window then reads that connection by name: still nothing preselected, whoever named it.
    for (const connection of ['claude:sign-in', 'claude:api-key']) {
      const named = await host.providerLaunchChoices('claude', DEFAULT_PROFILE_ID, connection)
      expect(named).toMatchObject({ defaultModel: null, defaultModelToSend: null })
      expect(named.list).toMatchObject({ lastPicked: null, startsOn: null })
    }
  })

  it('the window follows the unnamed read to the named one and still shows no model', async () => {
    await aHost()
    store.aPersonPicked('claude:sign-in', PLAN, 1)
    store.aPersonPicked('fictional-removed-connection', KEY, 2)
    const lists = createModelLists(() => ({
      providerLaunchChoices: (input) =>
        host.providerLaunchChoices(input.provider, input.profileId, input.connectionId),
      resolveProviderLaunch: async (input) => host.resolveProviderLaunch(input),
      addHandAddedModel: async () => [],
      deleteHandAddedModel: async () => [],
    }))

    await lists.read('claude', DEFAULT_PROFILE_ID)
    const route = lists.choices('claude', DEFAULT_PROFILE_ID)?.defaultConnectionId
    expect(route).toBe('claude:sign-in')
    await lists.read('claude', DEFAULT_PROFILE_ID, { connectionId: route })

    for (const choices of [
      lists.choices('claude', DEFAULT_PROFILE_ID),
      lists.choices('claude', DEFAULT_PROFILE_ID, route),
    ]) {
      expect(choices).not.toBeNull()
      expect(theFormStartsOn(choices)).toBeNull()
      expect(choices?.defaultModel).toBeNull()
    }

    // Once he picks, the pick is the latest and the same path shows it.
    store.aPersonPicked('claude:sign-in', PLAN, 3)
    await lists.read('claude', DEFAULT_PROFILE_ID, { connectionId: route, afresh: true })
    expect(theFormStartsOn(lists.choices('claude', DEFAULT_PROFILE_ID, route))).toEqual(PLAN)
  })

  it('an offline server stays preselected as unavailable, not replaced by a usable pick', async () => {
    await aHost()
    await host.setApiKey('claude', 'fictional-key-not-real')
    const server = addServerConnection(db, {
      provider: 'claude',
      name: 'Build box',
      host: 'build-box',
    })
    store.aPersonPicked('claude:api-key', KEY, 1)
    store.aPersonPicked(server.id, PLAN, 2)

    const choices = await read()
    expect(choices.defaultConnectionId).toBe(server.id)
    expect(standing(choices)).not.toBe('usable')
    expect((await resolved()).connectionId).toBe(server.id)
  })

  it('a sign-in that is not held stays preselected as unavailable', async () => {
    await aHost()
    await host.setApiKey('claude', 'fictional-key-not-real')
    store.aPersonPicked('claude:api-key', KEY, 1)
    store.aPersonPicked('claude:sign-in', PLAN, 2)
    signedIn = false
    vi.spyOn(host, 'checkProviderAuth').mockResolvedValue({
      state: 'absent',
      reason: 'Fictional sign-in missing',
    })

    const choices = await read()
    expect(choices).toMatchObject({ defaultConnectionId: 'claude:sign-in', ready: false })
    expect((await resolved()).connectionId).toBe('claude:sign-in')
  })

  it.each(['rejected', 'unpaid'] as const)(
    'a key the provider %s stays preselected as unavailable',
    async (answer) => {
      await aHost()
      await host.setApiKey('claude', 'fictional-key-not-real')
      store.aPersonPicked('claude:sign-in', PLAN, 1)
      store.aPersonPicked('claude:api-key', KEY, 2)
      const { door } = Reflect.get(host, 'deps') as RuntimeHostDeps
      door.keys.refusals.note(
        'claude:api-key',
        door.keys.saved('claude', 'claude:api-key').setAt!,
        answer,
        3,
      )

      const choices = await read()
      expect(choices).toMatchObject({ defaultConnectionId: 'claude:api-key', ready: false })
      expect(standing(choices)).not.toBe('usable')
      expect((await resolved()).connectionId).toBe('claude:api-key')
    },
  )

  it('a key that was removed stays preselected as unavailable', async () => {
    await aHost()
    await host.setApiKey('claude', 'fictional-key-not-real')
    store.aPersonPicked('claude:sign-in', PLAN, 1)
    store.aPersonPicked('claude:api-key', KEY, 2)
    await host.removeApiKey('claude')
    await reload()

    const choices = await read()
    expect(choices).toMatchObject({ defaultConnectionId: 'claude:api-key', ready: false })
    expect(standing(choices)).toBe('absent')
  })

  it.each([
    { claude: true, codex: true },
    { claude: false, codex: true },
    { claude: true, codex: false },
    { claude: false, codex: false },
  ])(
    'a fresh form opens on the latest pick across providers, and flips back (ready: $claude, $codex)',
    async (ready) => {
      await aHost()
      await host.setApiKey('claude', 'fictional-key-not-real')
      await host.setApiKey('codex', 'fictional-key-not-real')
      const providers = [
        { provider: 'claude' as const, ready: ready.claude },
        { provider: 'codex' as const, ready: ready.codex },
      ]
      const fresh = () => host.resolveProviderLaunch({ askedProvider: null, providers })
      store.aPersonPicked('claude:api-key', KEY, 1)
      store.aPersonPicked('codex:api-key', KEY, 2)
      await reload()

      expect(fresh()).toMatchObject({
        provider: 'codex',
        pickerProvider: 'codex',
        connectionId: 'codex:api-key',
      })
      const onCodex = await host.providerLaunchChoices('codex', DEFAULT_PROFILE_ID)
      expect(onCodex.defaultConnectionId).toBe('codex:api-key')
      expect(onCodex.defaultModel).toEqual(KEY)

      store.aPersonPicked('claude:api-key', KEY, 3)
      expect(fresh()).toMatchObject({ provider: 'claude', connectionId: 'claude:api-key' })
      // A provider the person names is the one asked for, whatever was picked last (a provider
      // named with no connection is still left to its readiness, as for any start).
      if (ready.codex) {
        expect(host.resolveProviderLaunch({ askedProvider: 'codex', providers })).toMatchObject({
          provider: 'codex',
          connectionId: 'codex:api-key',
        })
      }

      // A pick on a sign-in names no connection: the form opens on that provider's default one.
      store.aPersonPicked('codex:sign-in', PLAN, 4)
      expect(fresh()).toMatchObject({ provider: 'codex', connectionId: 'codex:sign-in' })
      // Readiness is only reported: the pick's provider stays whether or not it is ready.
      expect(fresh().readiness).toEqual(providers)
    },
  )

  it('the newest pick stays on its provider, not ready, over an older pick that is ready', async () => {
    await aHost()
    await host.setApiKey('claude', 'fictional-key-not-real')
    await host.setApiKey('codex', 'fictional-key-not-real')
    store.aPersonPicked('codex:api-key', KEY, 1)
    store.aPersonPicked('claude:api-key', KEY, 2)

    const answer = host.resolveProviderLaunch({
      askedProvider: null,
      providers: [
        { provider: 'claude', ready: false },
        { provider: 'codex', ready: true },
      ],
    })
    expect(answer).toMatchObject({
      provider: 'claude',
      pickerProvider: 'claude',
      connectionId: 'claude:api-key',
    })
    expect(answer.readiness).toContainEqual({ provider: 'claude', ready: false })
  })

  it.each([
    { provider: 'codex' as const, name: 'an added key connection' },
    { provider: 'claude' as const, name: 'an added key connection' },
  ])(
    'a pick made through the host on $provider’s $name survives a restart',
    async ({ provider }) => {
      await aHost()
      const added = addProviderConnection(db, { provider, name: 'Fictional key' })
      await host.setApiKey(provider, 'fictional-key-not-real', added.id)
      const providers = [
        { provider: 'claude' as const, ready: true },
        { provider: 'codex' as const, ready: true },
      ]
      await aPersonLaunched(host, provider, DEFAULT_PROFILE_ID, KEY, added.id)
      expect(store.lastPicked(provider, added.id)).toEqual(KEY)

      await restart()

      expect(host.resolveProviderLaunch({ askedProvider: null, providers })).toMatchObject({
        provider,
        connectionId: added.id,
      })
      const choices = await host.providerLaunchChoices(provider, DEFAULT_PROFILE_ID)
      expect(choices.defaultConnectionId).toBe(added.id)
      expect(choices.list.lastPicked).toEqual(KEY)
      expect(choices.defaultModel).toEqual(KEY)
    },
  )

  it('a pick the form’s own start recorded is what the window shows after a restart', async () => {
    await aHost()
    const added = addProviderConnection(db, { provider: 'codex', name: 'Fictional key' })
    await host.setApiKey('codex', 'fictional-key-not-real', added.id)
    await executeRuntimeCommand(host, aPersonsWindow, {
      kind: 'createSession',
      provider: 'codex',
      profileId: DEFAULT_PROFILE_ID,
      connectionId: added.id,
      model: KEY.model,
      reasoningEffort: KEY.effort,
      cwd: userData,
    })
    await vi.waitFor(() => expect(store.lastPicked('codex', added.id)).toEqual(KEY))

    await restart()
    const lists = createModelLists(() => ({
      providerLaunchChoices: (input) =>
        host.providerLaunchChoices(input.provider, input.profileId, input.connectionId),
      resolveProviderLaunch: async (input) => host.resolveProviderLaunch(input),
      addHandAddedModel: async () => [],
      deleteHandAddedModel: async () => [],
    }))

    // The window's order: resolve the fresh form, read that provider, then the route it answers.
    const { provider } = await lists.resolve({ askedProvider: null, providers: [] })
    expect(provider).toBe('codex')
    await lists.read(provider, DEFAULT_PROFILE_ID)
    const route = lists.choices(provider, DEFAULT_PROFILE_ID)?.defaultConnectionId
    expect(route).toBe(added.id)
    await lists.read(provider, DEFAULT_PROFILE_ID, { connectionId: route })
    expect(theFormStartsOn(lists.choices(provider, DEFAULT_PROFILE_ID, route))).toEqual(KEY)
  })

  /** The form's own start, as the window sends it, on a connection of `provider`. */
  const startOn = (
    provider: 'claude' | 'codex',
    connectionId: string,
    pair: typeof KEY,
    by: { passedOnBy?: string } = {},
  ) =>
    executeRuntimeCommand(host, aPersonsWindow, {
      kind: 'createSession',
      provider,
      profileId: DEFAULT_PROFILE_ID,
      connectionId,
      model: pair.model,
      reasoningEffort: pair.effort,
      cwd: userData,
      ...by,
    })

  it('a start by the assistant on another provider leaves the form on the person’s own pick', async () => {
    await aHost()
    await startOn('claude', 'claude:sign-in', PLAN)
    await vi.waitFor(() => expect(store.lastPicked('claude', 'claude:sign-in')).toEqual(PLAN))
    const codexKey = addProviderConnection(db, { provider: 'codex', name: 'Fictional codex key' })
    await host.setApiKey('codex', 'fictional-key-not-real', codexKey.id)
    const told = vi.spyOn(host, 'afterALaunch')
    const fresh = () => host.resolveProviderLaunch({ askedProvider: null, providers: [] })

    const by = { passedOnBy: 'sess_assistant' }
    const { sessionId } = (await startOn('codex', codexKey.id, KEY, by)) as { sessionId: string }
    await Promise.all(told.mock.results.map(({ value }) => value))
    expect(store.lastPicked('codex', codexKey.id)).toBeNull()
    expect(fresh()).toMatchObject({ provider: 'claude', connectionId: 'claude:sign-in' })

    // What it sets there because the person asked for it is theirs.
    const body = { kind: 'model', value: KEY.model, effort: KEY.effort, connectionId: codexKey.id }
    await executeRuntimeCommand(host, aPersonsWindow, {
      kind: 'setSessionSetting',
      sessionId,
      body,
    })
    await vi.waitFor(() =>
      expect(fresh()).toMatchObject({ provider: 'codex', connectionId: codexKey.id }),
    )
  })

  it.each([
    { listed: 'loaded', refuses: false },
    { listed: 'not loaded', refuses: true },
  ])(
    'a codex pick after earlier claude conversations and an older claude pick is the form’s after a restart (list $listed)',
    async ({ refuses }) => {
      await aHost()
      const claudeKey = addProviderConnection(db, {
        provider: 'claude',
        name: 'Fictional claude key',
      })
      const codexKey = addProviderConnection(db, { provider: 'codex', name: 'Fictional codex key' })
      await host.setApiKey('claude', 'fictional-key-not-real', claudeKey.id)
      await host.setApiKey('codex', 'fictional-key-not-real', codexKey.id)
      // Earlier conversations all ran on claude, so the front door's profile reads as a claude one.
      await startOn('claude', 'claude:sign-in', PLAN)
      await startOn('claude', claudeKey.id, KEY)
      await vi.waitFor(() => expect(store.lastPicked('claude', claudeKey.id)).toEqual(KEY))
      await startOn('codex', codexKey.id, KEY)
      await vi.waitFor(() => expect(store.lastPicked('codex', codexKey.id)).toEqual(KEY))

      for (const restarted of [false, true]) {
        if (restarted) await restart(refuses)
        const fresh = await host.resolveProviderLaunch({ askedProvider: null, providers: [] })
        expect(fresh).toMatchObject({ provider: 'codex', connectionId: codexKey.id })
        const choices = await host.providerLaunchChoices('codex', DEFAULT_PROFILE_ID)
        expect(choices.defaultConnectionId).toBe(codexKey.id)
        expect(choices.list.lastPicked).toEqual(KEY)
      }

      // Another claude start, with the lists loaded again, moves the form back to claude's
      // connection (a later moment, as a person's next start is).
      await restart()
      await new Promise((later) => setTimeout(later, 5))
      await startOn('claude', claudeKey.id, KEY)
      await vi.waitFor(() => expect(store.pickedKeys()[0]).toBe(claudeKey.id))
      expect(
        await host.resolveProviderLaunch({ askedProvider: null, providers: [] }),
      ).toMatchObject({ provider: 'claude', connectionId: claudeKey.id })
    },
  )

  it('a pick on the default connection through the host survives a restart', async () => {
    await aHost()
    await aPersonLaunched(host, 'claude', DEFAULT_PROFILE_ID, PLAN, 'claude:sign-in')
    expect(store.lastPicked('claude', 'claude:sign-in')).toEqual(PLAN)

    await restart()

    const choices = await read()
    expect(choices.defaultConnectionId).toBe('claude:sign-in')
    expect(choices.list.lastPicked).toEqual(PLAN)
    expect(choices.defaultModel).toEqual(PLAN)
  })

  it('an agent that names neither connection nor model is still refused', async () => {
    await aHost()
    await host.setApiKey('claude', 'fictional-key-not-real')
    store.aPersonPicked('claude:api-key', KEY, 2)
    store.createAgentIdentity({ slug: 'fern', provider: 'claude' }, { by: 'a-person' })
    const parent = await host.createSession(
      {
        provider: 'claude',
        profileId: 'moss',
        connectionId: 'claude:sign-in',
        model: PLAN.model,
        reasoningEffort: PLAN.effort,
      },
      aPersonsWindow,
    )

    const given = await host.giveWork(
      {
        profile: 'fern',
        to: 'new',
        conversation_title: 'Fictional job',
        title: 'Fictional check',
        brief: 'Return the fictional result.',
        definition_of_done: 'The fictional result is recorded.',
      } as never,
      { ownerId: agentCallerId(parent.sessionId) },
    )

    expect(given.ok).toBe(false)
    if (!given.ok) expect(given.refusal.rail).toBe('name-the-connection-and-model')
  })
})
