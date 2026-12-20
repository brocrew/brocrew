import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../src/main/db/connection'
import type { SessionStore } from '../src/main/db/session-store'
import { ModelCatalogues } from '../src/main/models/catalogues'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { theFormSends } from '../src/renderer/src/lib/model-lists'
import type { ModelCatalogue } from '../src/shared/model-choice-contracts'
import { DEFAULT_PROFILE_ID } from '../src/shared/runtime-ipc'
import { builtInConnection } from './lib/built-in-connections'
import { noCatalogueConnection } from './lib/no-catalogue-connection'
import { NULL_SESSION_STORE } from './lib/null-session-store'
import {
  aHostListingPerConnection,
  aModelRow,
  aPersonsWindow,
  openAScratchStore,
  removeAScratchStore,
} from './lib/a-host-listing-per-connection'
import type { DoorPieces } from './helpers/a-door'

/**
 * A key connection never replaces the model of a pick made
 * elsewhere, whether its list lacks that model or was not read, so what the picker shows starts.
 */
describe('what a new key’s untouched form shows is what it starts', () => {
  let userData: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost

  beforeEach(() => {
    const scratch = openAScratchStore('fictional-new-key-')
    userData = scratch.userData
    db = scratch.db
    store = scratch.store
  })
  afterEach(async () => {
    await host.closeAll()
    removeAScratchStore(userData, db)
  })

  async function aHost(
    connectionFor: NonNullable<DoorPieces['connectionFor']> = builtInConnection,
    keyListFails = false,
  ): Promise<void> {
    host = await aHostListingPerConnection(store, userData, { connectionFor }, keyListFails)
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
      aPersonsWindow,
    )

    expect(shown.list.notAsked === null).toBe(list === 'lacks it')
    expect(shown.defaultModel).toEqual(saved)
    expect(created.settings.model).toBe(saved.model)
    expect(created.settings.reasoningEffort).toBe(saved.effort)
    expect(store.lastPicked(provider, key)).toEqual(saved)
  })

  it('a give naming the key and a model uses that pair', async () => {
    // No sign-in here: a connection nobody names is the key.
    // The key's list is not read, so it judges no model: a list that holds the pair's model would.
    await aHost((provider, id) => builtInConnection(provider, id ?? `${provider}:api-key`), true)
    // Picked while a sign-in was here, so written as it was then.
    const saved = { model: 'on-the-plan', effort: 'low' }
    store.aPersonPicked('codex', saved, 1)
    await host.setApiKey('codex', 'fictional-key-not-real')
    store.createAgentIdentity(
      { slug: 'fern', displayName: null, provider: 'codex' },
      { by: 'a-person' },
    )
    const parent = await host.createSession(
      {
        provider: 'claude',
        profileId: 'moss',
        connectionId: 'claude:sign-in',
        model: 'on-the-plan',
        reasoningEffort: 'low',
      },
      aPersonsWindow,
    )

    const given = await host.giveWork(
      {
        profile: 'fern',
        connectionId: 'codex:api-key',
        ...saved,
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
  const read = (): ModelCatalogue => ({ ok: true, models: [aModelRow('on-the-key', 'high')] })
  const failed = (): ModelCatalogue => ({ ok: false, reason: 'refused', detail: 'Fictional' })

  for (const connectionId of [key, added]) {
    for (const [said, answer] of [
      ['its read list lacks it', read],
      ['the read failed', failed],
    ] as const) {
      it(`${connectionId}: keeps the pick where ${said}, and writes nothing`, async () => {
        const f = rig(answer)
        const list = await f.holder.modelList('codex', DEFAULT_PROFILE_ID, connectionId)
        expect(list.lastPicked).toEqual(pick)
        expect(list.startsOn).toMatchObject(pick)
        expect(f.written).not.toHaveBeenCalled()
      })
    }

    it(`${connectionId}: keeps a listed model and drops only its effort`, async () => {
      const f = rig(() => ({
        ok: true,
        models: [aModelRow('other', 'high'), aModelRow('on-the-plan', 'max')],
      }))
      const kept = { model: 'on-the-plan', effort: 'max' }
      const list = await f.holder.modelList('codex', DEFAULT_PROFILE_ID, connectionId)
      expect(list.startsOn).toMatchObject(kept)
      // The saved pair is not offered back as it stands, so the form never sends a changed one.
      expect(list.lastPicked).toBeNull()
      expect(f.written).not.toHaveBeenCalled()
    })

    it(`${connectionId}: counts a hand-added model as listed`, async () => {
      const f = rig(read, ['on-the-plan'])
      // Hand-added, so the effort it was picked at stands too.
      expect(
        (await f.holder.modelList('codex', DEFAULT_PROFILE_ID, connectionId)).startsOn,
      ).toMatchObject(pick)
    })

    it(`${connectionId}: keeps the model and effort a launch names`, async () => {
      const f = rig(read)
      expect(
        await f.holder.theSelectedModel('codex', { model: 'named', effort: 'low' }, connectionId),
      ).toMatchObject({ model: 'named', effort: 'low' })
    })
  }

  it('knows a hand-added model however its letters are spelled', async () => {
    const f = rig(read, ['On-The-Plan'])
    // Hand-added, so the effort it was picked at stands too.
    expect((await f.holder.modelList('codex', DEFAULT_PROFILE_ID, key)).startsOn).toMatchObject(
      pick,
    )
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
    expect((await holder.modelList('claude', DEFAULT_PROFILE_ID, added)).startsOn).toMatchObject({
      model: 'on-the-key',
      effort: 'high',
    })
  })

  it('leaves the sign-in’s pick as it was', async () => {
    const f = rig(read)
    expect(
      (await f.holder.modelList('codex', DEFAULT_PROFILE_ID, 'codex:sign-in')).startsOn,
    ).toMatchObject(pick)
  })
})
