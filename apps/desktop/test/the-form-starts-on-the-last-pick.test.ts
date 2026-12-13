import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { type ModelChoice, type ProviderRuntimeContext } from '@brobot2/runtime'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { ApiKeys } from '../src/main/connections/secrets'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { RuntimeHost, type RuntimeHostDeps } from '../src/main/runtime/runtime-host'
import { DEFAULT_PROFILE_ID } from '../src/shared/runtime-ipc'
import { listProviderConnections, resolveProviderConnection } from '../src/main/connections/records'
import { neutralHostDeps, syntheticProviderHome, fixtureLaunches } from './lib/host-fixture'
import { withADoor } from './helpers/a-door'

/**
 * The New conversation form starts on the connection and model a person last picked, read from the
 * shared store: the launch choices and the resolver both say so, and nothing else changes.
 */
const here = dirname(fileURLToPath(import.meta.url))
const row = (id: string): ModelChoice => ({
  id,
  label: id,
  isDefault: true,
  efforts: [{ id: 'low', label: 'low' }],
  defaultEffort: 'low',
})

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
    userData = mkdtempSync(join(tmpdir(), 'fictional-last-pick-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, join(here, '../src/main/db/migrations'))
    store = createSessionStore(db)
  })
  afterEach(async () => {
    await host.closeAll()
    db.close()
    rmSync(userData, { recursive: true, force: true })
  })

  class Listing extends FakeRuntime {
    constructor(
      provider: Provider,
      private readonly model: string,
    ) {
      super(provider)
    }
    override async listModels(context: ProviderRuntimeContext): Promise<ModelChoice[]> {
      await super.listModels(context)
      return [row(this.model)]
    }
  }

  const window = {
    ownerId: 'webContents:1',
    aPersonIsBehindIt: true,
    alive: true,
    send: () => {},
    sendLiveness: () => {},
  } as never

  /** A host over the same store and keys, as after a restart. */
  async function aHost(): Promise<void> {
    const keys = await ApiKeys.open(userData, () => 1)
    const home = syntheticProviderHome(() => userData)
    let started = 0
    host = new RuntimeHost(
      withADoor({
        store,
        apiKeys: keys,
        ...neutralHostDeps(() => userData),
        createRuntime: (p: Provider) => new Listing(p, 'on-the-plan'),
        prepareProviderHome: home,
        ...fixtureLaunches(() => userData),
        newSessionId: () => `fictional-session-${++started}`,
        prepareProviderLaunch: async (p, profile, connection) => ({
          home: await home(p, profile),
          runtime: new Listing(
            p,
            connection?.authMethod === 'api-key' ? 'on-the-key' : 'on-the-plan',
          ),
        }),
        listConnections: () =>
          (['claude', 'codex'] as const).flatMap((name) => listProviderConnections(db, name)),
        connectionFor: (provider, connectionId) =>
          resolveProviderConnection(db, {
            provider,
            connectionId,
            keySaved: true,
            signInHeld: () => signedIn,
          }),
      }),
    )
  }

  async function reload(): Promise<void> {
    await host.closeAll()
    await aHost()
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
    await host.aPersonPicked('claude', DEFAULT_PROFILE_ID, KEY, 'claude:api-key')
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
    expect((await resolved()).connectionId).toBe('claude:sign-in')
  })

  it('with no pick the form starts on the default connection, as it did', async () => {
    await aHost()
    await host.setApiKey('claude', 'fictional-key-not-real')

    expect((await read()).defaultConnectionId).toBe('claude:sign-in')
    expect((await resolved()).connectionId).toBe('claude:sign-in')
  })

  it('a pick on a connection that cannot be used any more falls back to the default', async () => {
    await aHost()
    await host.setApiKey('claude', 'fictional-key-not-real')
    store.aPersonPicked('claude:sign-in', PLAN, 1)
    store.aPersonPicked('claude:api-key', KEY, 2)
    await host.removeApiKey('claude')
    await reload()

    const choices = await read()
    expect(choices.defaultConnectionId).toBe('claude:sign-in')
    expect(choices.defaultModel).toEqual(PLAN)
    expect((await resolved()).connectionId).toBe('claude:sign-in')
  })

  it('a pick on a connection that is gone falls back to the default', async () => {
    await aHost()
    store.aPersonPicked('claude:sign-in', PLAN, 1)
    store.aPersonPicked('fictional-removed-connection', KEY, 2)

    expect((await read()).defaultConnectionId).toBe('claude:sign-in')
    expect((await resolved()).connectionId).toBe('claude:sign-in')
  })

  it('a pick on a sign-in that is not held leaves the saved key the default fell back to', async () => {
    await aHost()
    await host.setApiKey('claude', 'fictional-key-not-real')
    store.aPersonPicked('claude:api-key', KEY, 1)
    store.aPersonPicked('claude:sign-in', PLAN, 2)
    signedIn = false

    expect((await read()).defaultConnectionId).toBe('claude:api-key')
    expect((await resolved()).connectionId).toBe('claude:api-key')
  })

  it.each(['rejected', 'unpaid'] as const)(
    'a pick on a key the provider %s falls back to the default',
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
      expect(choices.defaultConnectionId).toBe('claude:sign-in')
      expect(choices.defaultModel).toEqual(PLAN)
      expect((await resolved()).connectionId).toBe('claude:sign-in')
    },
  )

  it('a fresh form opens on the latest pick across providers, and flips back', async () => {
    await aHost()
    await host.setApiKey('claude', 'fictional-key-not-real')
    await host.setApiKey('codex', 'fictional-key-not-real')
    const providers = [
      { provider: 'claude' as const, ready: true },
      { provider: 'codex' as const, ready: true },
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
    // A provider the person names is the one asked for, whatever was picked last.
    expect(host.resolveProviderLaunch({ askedProvider: 'codex', providers })).toMatchObject({
      provider: 'codex',
      connectionId: 'codex:api-key',
    })

    // A pick on a sign-in names no connection: the form opens on that provider's default one.
    store.aPersonPicked('codex:sign-in', PLAN, 4)
    expect(fresh()).toMatchObject({ provider: 'codex', connectionId: 'codex:sign-in' })
  })

  it('an agent that names neither connection nor model is still refused', async () => {
    await aHost()
    await host.setApiKey('claude', 'fictional-key-not-real')
    store.aPersonPicked('claude:api-key', KEY, 2)
    store.createAgentIdentity(
      { slug: 'fern', displayName: null, provider: 'claude' },
      { by: 'a-person' },
    )
    const parent = await host.createSession(
      {
        provider: 'claude',
        profileId: 'moss',
        connectionId: 'claude:sign-in',
        model: PLAN.model,
        reasoningEffort: PLAN.effort,
      },
      window,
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
