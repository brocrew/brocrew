import { describe, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import type { ModelCatalogue } from '../src/shared/model-choice-contracts'
import { ModelCatalogues } from '../src/main/models/catalogues'
import { DEFAULT_PROFILE_ID } from '../src/shared/runtime-ipc'
import { NULL_SESSION_STORE } from './lib/null-session-store'

/**
 * Cards 277 and 713 under 994 (design §4): a model list belongs to a connection, the two built-in
 * ones included, and is cached by that connection's id and revision.
 */

const signIn = 'codex:sign-in'
const key = 'codex:api-key'

function rig(
  closing: () => boolean = () => false,
  store: ConstructorParameters<typeof ModelCatalogues>[0] = NULL_SESSION_STORE,
) {
  const revisions = new Map<string, number>()
  const rows = new Map<string, string>([
    [signIn, 'fictional-subscription-model'],
    [key, 'fictional-key-model'],
  ])
  let byDefault = signIn
  const of = vi.fn<(provider: Provider) => string>(() => byDefault)
  const probe = vi.fn(
    async (_provider: Provider, _profile: string, id?: string): Promise<ModelCatalogue> => ({
      ok: true,
      models: [{ id: rows.get(id ?? '') ?? 'unasked', label: 'Fictional', isDefault: true }],
    }),
  )
  const holder = new ModelCatalogues(
    store,
    () => [DEFAULT_PROFILE_ID, 'fern'],
    probe,
    closing,
    () => null,
    () => 100,
    () => {},
    String,
    undefined,
    {
      of,
      builtIns: () => [signIn, key],
      keepsToItsOwnList: (_provider, id) => id === key,
      revision: (...asked) => revisions.get(asked[1] ?? '') ?? 0,
    },
  )
  const ids = async (connectionId?: string): Promise<string[]> =>
    (await holder.modelList('codex', DEFAULT_PROFILE_ID, connectionId)).models.map((one) => one.id)
  const asked = (): (string | undefined)[] => probe.mock.calls.map((call) => call[2])
  const bump = (id: string): void => {
    revisions.set(id, (revisions.get(id) ?? 0) + 1)
  }
  const useByDefault = (id: string): void => {
    byDefault = id
  }
  return { holder, probe, of, rows, ids, asked, bump, useByDefault }
}

describe('each connection keeps its own model list', () => {
  it('asks each built-in connection for its own list', async () => {
    const f = rig()
    expect(await f.ids(signIn)).toEqual(['fictional-subscription-model'])
    expect(await f.ids(key)).toEqual(['fictional-key-model'])
    expect(f.asked()).toEqual([signIn, key])
  })

  it('a change to one built-in connection does not clear the other', async () => {
    const f = rig()
    await f.ids(signIn)
    await f.ids(key)
    f.holder.forgetModels('codex', key)
    await f.ids(signIn)
    await f.ids(key)
    expect(f.asked()).toEqual([signIn, key, key])
  })

  it('a new revision refreshes that connection’s list only', async () => {
    const f = rig()
    await f.ids(signIn)
    await f.ids(key)
    f.rows.set(key, 'fictional-new-key-model')
    f.bump(key)
    expect(await f.ids(key)).toEqual(['fictional-new-key-model'])
    expect(await f.ids(signIn)).toEqual(['fictional-subscription-model'])
    expect(f.asked()).toEqual([signIn, key, key])
  })

  it('drops an answer that arrives for an older revision', async () => {
    const f = rig()
    let release!: (catalogue: ModelCatalogue) => void
    f.probe.mockImplementationOnce(
      () =>
        new Promise<ModelCatalogue>((resolve) => {
          release = resolve
        }),
    )
    const before = f.ids(key)
    await vi.waitFor(() => expect(f.probe).toHaveBeenCalledTimes(1))
    f.bump(key)
    release({ ok: true, models: [{ id: 'fictional-old-model', label: 'Old' }] })
    expect(await before).toEqual(['fictional-key-model'])
    expect(await f.ids(key)).toEqual(['fictional-key-model'])
    expect(f.probe).toHaveBeenCalledTimes(2)
  })

  it('gives the panel, the picker and a launch on one connection the same read', async () => {
    const f = rig()
    f.useByDefault(key)
    expect(await f.ids()).toEqual(['fictional-key-model'])
    expect(await f.ids(key)).toEqual(['fictional-key-model'])
    const form = await f.holder.modelList('codex', DEFAULT_PROFILE_ID, key)
    expect(form.startsOn?.model).toBe('fictional-key-model')
    await expect(
      f.holder.theSelectedModel('codex', { model: 'fictional-key-model' }, key),
    ).resolves.toMatchObject({ model: 'fictional-key-model', effort: null, from: 'named' })
    expect(f.asked()).toEqual([key])
  })

  it('refreshes both built-in lists when the bundled program changes version', async () => {
    const f = rig()
    f.holder.setProviderVersion('codex', '0.1.0')
    await f.ids(signIn)
    await f.ids(key)
    f.holder.setProviderVersion('codex', '0.2.0')
    await f.ids(signIn)
    await f.ids(key)
    expect(f.asked()).toEqual([signIn, key, signIn, key])
  })

  it('refreshes both built-in lists when no one connection is named', async () => {
    const f = rig()
    await f.ids(signIn)
    await f.ids(key)
    f.holder.forgetModels('codex')
    await f.ids(signIn)
    await f.ids(key)
    expect(f.asked()).toEqual([signIn, key, signIn, key])
  })

  /** A person who last picked a model only the subscription lists. */
  const pickedOnTheSubscription = {
    ...NULL_SESSION_STORE,
    lastPicked: () => ({ model: 'fictional-subscription-model', effort: null }),
  }

  it.each([DEFAULT_PROFILE_ID, 'fern'])(
    'keeps the earlier model on a newly added key’s picker, for %s',
    async (profile) => {
      const f = rig(() => false, pickedOnTheSubscription)
      const onKey = await f.holder.modelList('codex', profile, key)
      expect(onKey.lastPicked?.model).toBe('fictional-subscription-model')
      expect(onKey.startsOn?.model).toBe('fictional-subscription-model')
      const onSignIn = await f.holder.modelList('codex', profile, signIn)
      expect(onSignIn.lastPicked?.model).toBe('fictional-subscription-model')
      expect(onSignIn.startsOn?.model).toBe('fictional-subscription-model')
    },
  )

  it('does the same where the key is the default and no connection is named', async () => {
    const f = rig(() => false, pickedOnTheSubscription)
    f.useByDefault(key)
    const unnamed = await f.holder.modelList('codex')
    expect(unnamed.lastPicked?.model).toBe('fictional-subscription-model')
    expect(unnamed.startsOn?.model).toBe('fictional-subscription-model')
  })

  it('names the sign-in’s rows to agents without looking the default up', async () => {
    const f = rig()
    await f.ids(signIn)
    f.of.mockClear()
    expect(f.holder.theListsAsLastRead().codex?.map((one) => one.id)).toEqual([
      'fictional-subscription-model',
    ])
    expect(f.of).not.toHaveBeenCalled()
  })

  it('hands back the default connection’s cached list during a quit without resolving it', async () => {
    let closing = false
    const f = rig(() => closing)
    await f.ids()
    closing = true
    f.of.mockImplementation(() => {
      throw new Error('the database is closed')
    })
    await expect(f.holder.providerModels(DEFAULT_PROFILE_ID, 'codex')).resolves.toMatchObject({
      ok: true,
    })
  })
})
