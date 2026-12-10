import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { type ModelChoice, type ProviderRuntimeContext } from '@brobot2/runtime'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { ApiKeys } from '../src/main/connections/secrets'
import { ModelCatalogues } from '../src/main/models/catalogues'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { theFormSends } from '../src/renderer/src/lib/model-lists'
import type { ModelCatalogue } from '../src/shared/model-choice-contracts'
import { DEFAULT_PROFILE_ID } from '../src/shared/runtime-ipc'
import { builtInConnection } from './lib/built-in-connections'
import { neutralHostDeps, syntheticProviderHome, fixtureLaunches } from './lib/host-fixture'
import { noCatalogueConnection } from './lib/no-catalogue-connection'
import { NULL_SESSION_STORE } from './lib/null-session-store'
import { withADoor, type DoorPieces } from './helpers/a-door'

/**
 * Card 994 follow-up: a key connection never replaces the model of a pick or an agent's default made
 * elsewhere, whether its list lacks that model or was not read, so what the picker shows starts.
 */
const here = dirname(fileURLToPath(import.meta.url))
const row = (id: string, effort = 'low'): ModelChoice => ({
  id,
  label: id,
  isDefault: true,
  efforts: [{ id: effort, label: effort }],
  defaultEffort: effort,
})

describe('what a new key’s untouched form shows is what it starts', () => {
  let userData: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'fictional-new-key-'))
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
      private readonly refuses = false,
    ) {
      super(provider)
    }
    override async listModels(context: ProviderRuntimeContext): Promise<ModelChoice[]> {
      await super.listModels(context)
      if (this.refuses) throw new Error('fictional refusal')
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

  async function aHost(
    connectionFor: NonNullable<DoorPieces['connectionFor']> = builtInConnection,
    keyListFails = false,
  ): Promise<void> {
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
          runtime:
            connection?.authMethod === 'api-key'
              ? new Listing(p, 'on-the-key', keyListFails)
              : new Listing(p, 'on-the-plan'),
        }),
        connectionFor,
      }),
    )
  }

  it.each([
    ['claude', 'lacks it'],
    ['codex', 'lacks it'],
    ['claude', 'was not read'],
    ['codex', 'was not read'],
  ] as const)('%s: keeps the pick where the key’s list %s', async (provider, list) => {
    await aHost(builtInConnection, list === 'was not read')
    const saved = { model: 'on-the-plan', effort: 'low' }
    // Picked before each connection kept its own, which the built-in ones start from.
    store.aPersonPicked(provider, saved, 1)
    await host.setApiKey(provider, 'fictional-key-not-real')
    const key = `${provider}:api-key`

    const shown = await host.providerLaunchChoices(provider, DEFAULT_PROFILE_ID, key)
    const sends = theFormSends({ model: '', reasoningEffort: '' } as never, shown)
    const created = await host.createSession(
      {
        provider,
        profileId: DEFAULT_PROFILE_ID,
        connectionId: key,
        ...(sends === null
          ? {}
          : { model: sends.model, reasoningEffort: sends.effort ?? undefined }),
      },
      window,
    )

    expect(shown.list.notAsked === null).toBe(list === 'lacks it')
    expect(shown.defaultModel).toEqual(saved)
    expect(created.settings.model).toBe(saved.model)
    expect(created.settings.reasoningEffort).toBe(saved.effort)
    expect(store.lastPicked(provider, key)).toEqual(saved)
  })

  it('a give naming no connection, where the key is the default, keeps the pick', async () => {
    // No sign-in here: a connection nobody names is the key.
    await aHost((provider, id) => builtInConnection(provider, id ?? `${provider}:api-key`))
    // Picked while a sign-in was here, so written as it was then.
    const saved = { model: 'on-the-plan', effort: 'low' }
    store.aPersonPicked('codex', saved, 1)
    await host.setApiKey('codex', 'fictional-key-not-real')
    store.createAgentIdentity(
      { slug: 'fern', displayName: null, provider: 'codex' },
      { by: 'a-person' },
    )
    const parent = await host.createSession(
      { provider: 'claude', profileId: 'moss', model: 'on-the-plan', reasoningEffort: 'low' },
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

    if (!given.ok) throw new Error(given.refusal.reason)
    expect(store.connectionOf(given.owner)).toBe('codex:api-key')
    expect(store.whatItRunsOn(given.owner)?.model).toBe('on-the-plan')
    expect(store.lastPicked('codex', 'codex:api-key')).toEqual(saved)
  })
})

describe('one rule for what a key connection inherits', () => {
  const key = 'codex:api-key'
  const added = 'fictional-added-key'
  const pick = { model: 'on-the-plan', effort: 'low' }

  function rig(read: () => ModelCatalogue, handAdded: readonly string[] = []) {
    const written = vi.fn()
    const holder = new ModelCatalogues(
      {
        ...NULL_SESSION_STORE,
        lastPicked: () => pick,
        handAddedModels: () => [...handAdded],
        aPersonPicked: written,
        setModelChoice: written,
      },
      () => [DEFAULT_PROFILE_ID],
      async () => read(),
      () => false,
      () => null,
      () => 100,
      () => {},
      String,
      undefined,
      noCatalogueConnection,
    )
    return { holder, written }
  }
  const read = (): ModelCatalogue => ({ ok: true, models: [row('on-the-key', 'high')] })
  const failed = (): ModelCatalogue => ({ ok: false, reason: 'refused', detail: 'Fictional' })

  for (const connectionId of [key, added]) {
    for (const [said, answer] of [
      ['its read list lacks it', read],
      ['the read failed', failed],
    ] as const) {
      it(`${connectionId}: keeps the pick where ${said}, and writes nothing`, async () => {
        const f = rig(answer)
        expect(await f.holder.theSelectedModel('codex', null, {}, connectionId)).toMatchObject(pick)
        const list = await f.holder.modelList('codex', DEFAULT_PROFILE_ID, connectionId)
        expect(list.lastPicked).toEqual(pick)
        expect(list.startsOn).toMatchObject(pick)
        expect(f.written).not.toHaveBeenCalled()
      })
    }

    it(`${connectionId}: keeps a listed model and drops only its effort`, async () => {
      const f = rig(() => ({ ok: true, models: [row('other', 'high'), row('on-the-plan', 'max')] }))
      const kept = { model: 'on-the-plan', effort: 'max' }
      expect(await f.holder.theSelectedModel('codex', null, {}, connectionId)).toMatchObject(kept)
      const list = await f.holder.modelList('codex', DEFAULT_PROFILE_ID, connectionId)
      expect(list.startsOn).toMatchObject(kept)
      // The saved pair is not offered back as it stands, so the form never sends a changed one.
      expect(list.lastPicked).toBeNull()
      expect(f.written).not.toHaveBeenCalled()
    })

    it(`${connectionId}: counts a hand-added model as listed`, async () => {
      const f = rig(read, ['on-the-plan'])
      // Hand-added, so the effort it was picked at stands too.
      expect(await f.holder.theSelectedModel('codex', null, {}, connectionId)).toMatchObject(pick)
    })

    it(`${connectionId}: never replaces a named model, or the pick under a named effort`, async () => {
      const f = rig(read)
      expect(
        await f.holder.theSelectedModel(
          'codex',
          null,
          { model: 'named', effort: 'low' },
          connectionId,
        ),
      ).toMatchObject({ model: 'named', effort: 'low' })
      expect(
        await f.holder.theSelectedModel('codex', null, { effort: 'low' }, connectionId),
      ).toMatchObject({ model: 'on-the-plan', effort: 'low' })
    })
  }

  it('knows a hand-added model however its letters are spelled', async () => {
    const f = rig(read, ['On-The-Plan'])
    // Hand-added, so the effort it was picked at stands too.
    expect(await f.holder.theSelectedModel('codex', null, {}, key)).toMatchObject(pick)
  })

  it('does not take the provider’s by-name default for a pick on an added connection', async () => {
    const holder = new ModelCatalogues(
      NULL_SESSION_STORE,
      () => [DEFAULT_PROFILE_ID],
      async () => read(),
      () => false,
      () => null,
      () => 100,
      () => {},
      String,
      undefined,
      noCatalogueConnection,
    )
    expect(await holder.theSelectedModel('claude', null, {}, added)).toMatchObject({
      model: 'on-the-key',
      effort: 'high',
    })
  })

  it('leaves the sign-in’s pick as it was', async () => {
    const f = rig(read)
    expect(await f.holder.theSelectedModel('codex', null, {}, 'codex:sign-in')).toMatchObject(pick)
  })
})
