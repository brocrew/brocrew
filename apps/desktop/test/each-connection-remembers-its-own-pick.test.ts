import { describe, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { ModelCatalogues } from '../src/main/models/catalogues'
import type { ModelCatalogue } from '../src/shared/model-choice-contracts'
import { DEFAULT_PROFILE_ID as me } from '../src/shared/runtime-ipc'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

const small = { model: 'fictional-small', effort: null }
const large = { model: 'fictional-large', effort: null }
const added = 'fictional-added-connection'

const scratch = hostsOverAScratchDatabase('fictional-picks-')

/** Every connection lists the same two models, so only what is remembered tells them apart. */
function rig(provider: Provider, byDefault = `${provider}:sign-in`) {
  const signIn = `${provider}:sign-in`
  const key = `${provider}:api-key`
  const probe = async (): Promise<ModelCatalogue> => ({
    ok: true,
    models: [
      { id: small.model, label: 'Small', isDefault: true },
      { id: large.model, label: 'Large' },
    ],
  })
  const holder = new ModelCatalogues(
    scratch.store,
    () => [me],
    probe,
    () => false,
    () => null,
    () => 100,
    () => {},
    String,
    undefined,
    {
      of: () => byDefault,
      builtIns: () => [signIn, key],
      keepsToItsOwnList: (_provider, id) => id !== signIn,
      revision: () => 0,
    },
  )
  const picked = async (connectionId: string): Promise<string | null> =>
    (await holder.modelList(provider, me, connectionId)).lastPicked?.model ?? null
  const pick = (pair: typeof small, connectionId?: string): Promise<void> =>
    holder.aPersonPicked(provider, me, pair, connectionId)
  /** The row an older build reads, and the only one it reads. */
  const olderBuildReads = (): unknown =>
    scratch.db
      .prepare('SELECT last_model FROM provider_model_setting WHERE provider = ?')
      .get(provider)
  return { holder, signIn, key, picked, pick, olderBuildReads }
}

describe.each(['claude', 'codex'] as const)(
  '%s: each connection remembers its own pick',
  (name) => {
    it('starts the built-in ones from the pick saved before, and an added one from none', async () => {
      scratch.store.aPersonPicked(name, small, 1)
      const f = rig(name)
      expect(await f.picked(f.signIn)).toBe(small.model)
      expect(await f.picked(f.key)).toBe(small.model)
      expect(await f.picked(added)).toBeNull()

      await f.pick(large, f.key)
      expect(await f.picked(f.key)).toBe(large.model)
      expect(await f.picked(f.signIn)).toBe(small.model)
      expect(await f.picked(added)).toBeNull()

      await f.pick(large, added)
      expect(await f.picked(added)).toBe(large.model)
      expect(await f.picked(f.signIn)).toBe(small.model)

      await f.holder.addHandAddedModel(name, 'fictional-typed')
      expect(f.olderBuildReads()).toEqual({ last_model: small.model })
    })

    it('keeps both of two picks made together on two connections', async () => {
      const f = rig(name)
      await Promise.all([f.pick(small, f.signIn), f.pick(large, added)])
      expect([await f.picked(f.signIn), await f.picked(added)]).toEqual([small.model, large.model])
    })

    it('remembers a pick naming no connection on the one a start takes', async () => {
      const f = rig(name, `${name}:api-key`)
      await f.pick(large)
      expect(scratch.store.lastPicked(name, f.key)).toEqual(large)
      expect(scratch.store.lastPicked(name, f.signIn)).toBeNull()
      expect(f.olderBuildReads()).toBeUndefined()
      const next = { ...large, from: 'the-last-pick' }
      expect(f.holder.theSelectedPairIfNamed(name, null)).toEqual(next)
      expect(f.holder.theSelectedPairIfNamed(name, null, f.signIn)).not.toEqual(next)
    })
  },
)
