import { expect, it, vi } from 'vitest'
import { followLaunchChanges } from '../src/renderer/src/phone/follow-launch-changes'
import type { ProvidersChangedMessage } from '../src/shared/runtime-ipc'
import type { Provider } from '@brobot2/shared'
import type { ProviderLaunchChoices, ProviderModelReadInput } from '../src/shared/provider-launch'
import type { ListedModel } from '../src/shared/model-choice-contracts'
import { DEFAULT_PROFILE_ID } from '../src/shared/runtime-ipc'
import { createModelLists, type ModelLists } from '../src/renderer/src/lib/model-lists'
import { ownSignInFacts } from '../src/renderer/src/lib/sign-in-gesture'

const firstId = 'fictional-endpoint-a'
const otherId = 'fictional-endpoint-b'
/** The built-in connections, spelled as the host says them, not as `provider:method`. */
const builtInIds = ['fictional-subscription-home', 'fictional-own-key']

function row(id: string): ListedModel {
  return { id, label: id, addedBy: 'the-provider' }
}

function facts(provider: Provider, id?: string, profile?: string): ProviderLaunchChoices {
  const prefix = id === firstId ? 'a' : id === otherId ? 'b' : 'legacy'
  const model = `${prefix}-${profile === 'fern' ? '2' : '1'}`
  const pair = { model, effort: null }
  return {
    list: {
      provider,
      models: [1, 2].map((n) => row(`${prefix}-${n}`)),
      notAsked: null,
      standIn: null,
      lastPicked: null,
      startsOn: { ...pair, from: 'the-providers-default' },
    },
    auth: { state: 'usable', login: 'account', expiresAt: null },
    defaultConnectionId: id ?? `${provider}:sign-in`,
    ready: id !== `${provider}:sign-in`,
    defaultModel: pair,
    defaultModelToSend: null,
  }
}

function pending() {
  let resolve!: (answer: ProviderLaunchChoices) => void
  const promise = new Promise<ProviderLaunchChoices>((release) => {
    resolve = release
  })
  return { promise, resolve }
}

function fixture(
  provider: Provider,
  receive = async (input: ProviderModelReadInput) =>
    facts(input.provider, input.connectionId, input.profileId),
) {
  const read = vi.fn(receive)
  const add = vi.fn(async (): Promise<readonly string[]> => [])
  const remove = vi.fn(async (): Promise<readonly string[]> => [])
  const signInOf = ownSignInFacts(() => builtInIds[0])
  const lists = createModelLists(
    () => ({
      providerLaunchChoices: read,
      resolveProviderLaunch: async () => {
        throw new Error('No selection request')
      },
      addHandAddedModel: add,
      deleteHandAddedModel: remove,
    }),
    (_provider, connectionId) => builtInIds.includes(connectionId),
    signInOf,
  )
  const held: (p: Provider, profile?: string, id?: string) => ReturnType<ModelLists['held']> =
    lists.held.bind(lists)
  const choices: (p: Provider, profile?: string, id?: string) => ReturnType<ModelLists['choices']> =
    lists.choices.bind(lists)
  const readiness: (
    p: Provider,
    profile?: string,
    id?: string,
  ) => ReturnType<ModelLists['readiness']> = lists.readiness.bind(lists)
  return {
    lists,
    signInOf,
    read,
    add,
    remove,
    ask(id?: string, profile?: string, once = false) {
      const options = { once, ...(id === undefined ? {} : { connectionId: id }) }
      return lists.read(provider, profile, options)
    },
    held: (id?: string, profile?: string) => held(provider, profile, id),
    choices: (id?: string, profile?: string) => choices(provider, profile, id),
    readiness: (id?: string, profile?: string) => readiness(provider, profile, id),
  }
}

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: two connections in one profile retain their own rows and exact read identity`, async () => {
    const f = fixture(provider)
    await f.ask(firstId)
    await f.ask(otherId)
    expect(f.read.mock.calls).toEqual([
      [{ provider, connectionId: firstId }],
      [{ provider, connectionId: otherId }],
    ])
    expect(f.held(firstId)).toEqual({ state: 'answered', list: facts(provider, firstId).list })
    expect(f.held(otherId)).toEqual({ state: 'answered', list: facts(provider, otherId).list })
  })

  it(`${provider}: profiles retain separate choices over the same connection rows`, async () => {
    const f = fixture(provider)
    await f.ask(firstId, DEFAULT_PROFILE_ID)
    await f.ask(firstId, 'fern')
    expect(f.choices(firstId, DEFAULT_PROFILE_ID)?.defaultModel).toEqual({
      model: 'a-1',
      effort: null,
    })
    expect(f.choices(firstId, 'fern')?.defaultModel).toEqual({ model: 'a-2', effort: null })
    expect(f.choices(firstId, DEFAULT_PROFILE_ID)?.list.models).toEqual(
      f.choices(firstId, 'fern')?.list.models,
    )
  })

  it(`${provider}: a read joins only its own route while another route is still pending`, async () => {
    const a = pending()
    const b = pending()
    const f = fixture(provider, async (input) =>
      input.connectionId === firstId
        ? a.promise
        : input.connectionId === otherId
          ? b.promise
          : facts(provider),
    )
    const reads = [f.ask(firstId), f.ask(firstId), f.ask(otherId)]
    try {
      expect(f.read).toHaveBeenCalledTimes(2)
      expect(f.held(firstId)).toEqual({ state: 'asking' })
      expect(f.held(otherId)).toEqual({ state: 'asking' })
    } finally {
      a.resolve(facts(provider, firstId))
      b.resolve(facts(provider, otherId))
      await Promise.all(reads)
    }
  })

  it(`${provider}: a late previous-route response cannot replace the selected route's rows`, async () => {
    const a = pending()
    const f = fixture(provider, async (input) =>
      input.connectionId === firstId ? a.promise : facts(provider, input.connectionId),
    )
    const first = f.ask(firstId)
    try {
      await f.ask(otherId)
      expect(f.choices(otherId)?.defaultModel?.model).toBe('b-1')
    } finally {
      a.resolve(facts(provider, firstId))
      await first
    }
    expect(f.choices(otherId)?.list.models).toEqual(facts(provider, otherId).list.models)
    expect(f.choices(firstId)?.list.models).toEqual(facts(provider, firstId).list.models)
  })

  it(`${provider}: built-in modes keep their own model rows and distinct readiness facts`, async () => {
    let revision = 0
    const f = fixture(provider, async (input) => {
      const answer = facts(provider, input.connectionId)
      const model = `own-${++revision}`
      const auth =
        input.connectionId === builtInIds[1]
          ? { state: 'absent' as const, reason: 'Fictional key refused.' }
          : { state: 'usable' as const, login: 'account' as const, expiresAt: null }
      return {
        ...answer,
        auth,
        ready: auth.state === 'usable',
        list: { ...answer.list, models: [row(model)] },
      }
    })
    const signin = builtInIds[0]!
    const key = builtInIds[1]!
    await f.ask(signin)
    await f.ask(key)
    expect(f.choices(signin)?.ready).toBe(true)
    expect(f.choices(key)?.ready).toBe(false)
    expect(f.readiness(signin)).toEqual({ state: 'settled', ready: true, reason: null })
    expect(f.readiness(key)).toEqual({ state: 'settled', ready: false, reason: null })
    expect(f.choices(signin)?.auth).toMatchObject({ state: 'usable', login: 'account' })
    expect(f.choices(key)?.auth).toMatchObject({
      state: 'absent',
      reason: 'Fictional key refused.',
    })
    expect(f.signInOf({ provider, profileId: DEFAULT_PROFILE_ID })).toBe(
      f.signInOf({ provider, profileId: DEFAULT_PROFILE_ID, connectionId: signin }),
    )
    expect(f.signInOf({ provider, profileId: DEFAULT_PROFILE_ID, connectionId: key })).not.toBe(
      f.signInOf({ provider, profileId: DEFAULT_PROFILE_ID, connectionId: signin }),
    )
    expect(f.choices(signin)?.list.models[0]?.id).toBe('own-1')
    expect(f.choices(key)?.list.models[0]?.id).toBe('own-2')
  })

  it(`${provider}: forgetting credentials retires old responses across connection scopes`, async () => {
    const a = pending()
    const b = pending()
    let firstA = true
    const fresh = facts(provider, firstId, 'fern')
    const f = fixture(provider, async (input) => {
      if (input.connectionId === firstId && firstA) {
        firstA = false
        return a.promise
      }
      if (input.connectionId === otherId) return b.promise
      return input.connectionId === firstId ? fresh : facts(provider)
    })
    const old = [f.ask(firstId), f.ask(otherId)]
    try {
      f.lists.forget(DEFAULT_PROFILE_ID)
      await f.ask(firstId)
    } finally {
      a.resolve(facts(provider, firstId))
      b.resolve(facts(provider, otherId))
      await Promise.all(old)
    }
    expect(f.choices(firstId)?.defaultModel?.model).toBe('a-2')
    expect(f.held(otherId)).toBeNull()
  })

  it(`${provider}: advertised fresh-default metadata cannot supply rows before its scoped read`, async () => {
    const a = pending()
    const f = fixture(provider, async (input) =>
      input.connectionId === firstId
        ? a.promise
        : {
            ...facts(provider),
            auth: { state: 'absent', reason: 'Fictional key refused.' },
            defaultConnectionId: firstId,
            connections: [
              {
                id: firstId,
                provider,
                name: 'Fictional subscription',
                authMethod: 'sign-in',
                credentialSource: 'provider-sign-in',
                enabled: true,
                kind: `${provider}-subscription`,
                auth: { state: 'usable', login: 'account', expiresAt: null },
              },
            ],
          },
    )
    await f.ask()
    expect(f.read).toHaveBeenCalledExactlyOnceWith({ provider })
    expect(f.choices()?.defaultConnectionId).toBe(firstId)
    expect(f.choices()?.auth).toMatchObject({ state: 'usable', login: 'account' })
    expect(f.choices()?.ready).toBe(true)
    const fact = f.signInOf({ provider, profileId: DEFAULT_PROFILE_ID, connectionId: firstId })
    expect(fact.auth).toBeNull()
    expect(fact.issued).toBe(0)
    expect(f.held(firstId)).toBeNull()
    const scoped = f.ask(firstId)
    try {
      expect(f.held(firstId)).toEqual({ state: 'asking' })
      expect(f.choices(firstId)).toBeNull()
    } finally {
      a.resolve(facts(provider, firstId))
      await scoped
    }
    expect(f.choices(firstId)?.defaultModel?.model).toBe('a-1')
  })

  it(`${provider}: once and failure retry apply to the selected route without retiring its neighbor`, async () => {
    let first = true
    const f = fixture(provider, async (input) => {
      if (input.connectionId === firstId && first) {
        first = false
        const answer = facts(provider, firstId)
        return {
          ...answer,
          list: {
            ...answer.list,
            models: [],
            notAsked: { ok: false, reason: 'refused', detail: 'Fictional endpoint warming up' },
          },
        }
      }
      return facts(provider, input.connectionId)
    })
    await f.ask(firstId, undefined, true)
    await f.ask(firstId, undefined, true)
    expect(f.read).toHaveBeenCalledTimes(1)
    await f.ask(otherId)
    await f.ask(firstId)
    expect(f.read).toHaveBeenCalledTimes(3)
    expect(f.choices(firstId)?.list.notAsked).toBeNull()
    expect(f.choices(otherId)?.defaultModel?.model).toBe('b-1')
  })
  it(`${provider}: add, remove and roster reread keep every recorded route identity`, async () => {
    const manual: string[] = []
    const failedId = 'fictional-failed-endpoint'
    const f = fixture(provider, async (input) => {
      const answer = facts(provider, input.connectionId, input.profileId)
      const added = manual.map((id): ListedModel => ({ ...row(id), addedBy: 'a-person' }))
      return input.connectionId === failedId
        ? {
            ...answer,
            list: {
              ...answer.list,
              models: [],
              notAsked: { ok: false, reason: 'refused', detail: 'Fictional failed neighbor' },
            },
          }
        : { ...answer, list: { ...answer.list, models: [...answer.list.models, ...added] } }
    })
    await f.ask(firstId)
    await f.ask(otherId, 'fern')
    f.add.mockImplementationOnce(async () => {
      manual.push('manual')
      return manual
    })
    await expect(f.lists.add(provider, ' manual ')).resolves.toBeNull()
    expect(f.add).toHaveBeenCalledExactlyOnceWith({ provider, model: 'manual' })
    expect(f.choices(firstId)?.list.models.map((m) => m.id)).toEqual(['a-1', 'a-2', 'manual'])
    expect(f.choices(otherId, 'fern')?.list.models.map((m) => m.id)).toEqual([
      'b-1',
      'b-2',
      'manual',
    ])
    f.remove.mockImplementationOnce(async () => {
      manual.splice(0)
      return []
    })
    await expect(f.lists.remove(provider, 'manual')).resolves.toBeNull()
    expect(f.remove).toHaveBeenCalledExactlyOnceWith({ provider, model: 'manual' })
    expect(f.choices(firstId)?.list.models.map((m) => m.id)).toEqual(['a-1', 'a-2'])
    expect(f.choices(otherId, 'fern')?.list.models.map((m) => m.id)).toEqual(['b-1', 'b-2'])
    await f.ask(failedId)
    const beforeRosterRead = f.read.mock.calls.length
    manual.push('from-another-window')
    await f.lists.reread()
    expect(f.read.mock.calls.slice(beforeRosterRead)).toEqual([
      [{ provider, connectionId: firstId }],
      [{ provider, profileId: 'fern', connectionId: otherId }],
    ])
    expect(f.choices(firstId)?.list.models.at(-1)?.id).toBe('from-another-window')
    expect(f.choices(otherId, 'fern')?.list.models.at(-1)?.id).toBe('from-another-window')
    expect(f.choices(otherId, 'fern')?.defaultModel?.model).toBe('b-2')
    expect(f.choices(failedId)?.list.notAsked).toEqual({
      ok: false,
      reason: 'refused',
      detail: 'Fictional failed neighbor',
    })
  })

  it(`${provider}: a missing profile borrows neither another route's rows nor its read failure`, async () => {
    const f = fixture(provider, async (input) => {
      const answer = facts(provider, input.connectionId, input.profileId)
      const manual: ListedModel = { ...row('manual'), addedBy: 'a-person' }
      return input.profileId === 'missing'
        ? {
            ...answer,
            list: {
              ...answer.list,
              models: [manual],
              notAsked: { ok: false, reason: 'no-profile' },
            },
          }
        : { ...answer, list: { ...answer.list, models: [...answer.list.models, manual] } }
    })
    await f.ask(otherId)
    await f.ask(firstId, 'missing')
    expect(f.choices(firstId, 'missing')?.list.notAsked).toEqual({
      ok: false,
      reason: 'no-profile',
    })
    expect(f.choices(firstId, 'missing')?.list.models.map((m) => m.id)).toEqual(['manual'])
    expect(f.choices(otherId)?.list.models.map((m) => m.id)).toEqual(['b-1', 'b-2', 'manual'])
    await f.ask(firstId, 'fern')
    expect(f.choices(firstId, 'missing')?.list.models.map((m) => m.id)).toEqual(['manual'])
    expect(f.choices(otherId)?.list.notAsked).toBeNull()
  })

  it(`${provider}: refreshing credentials re-reads a pending named catalogue and disowns its first reply`, async () => {
    const old = pending()
    const replacement = pending()
    let reads = 0
    const f = fixture(provider, () => (++reads === 1 ? old.promise : replacement.promise))
    const first = f.ask(firstId)
    const fresh = facts(provider, firstId)
    f.lists.forget(DEFAULT_PROFILE_ID, { provider, retainAnswered: true })
    const refresh = f.lists.reread(provider)
    try {
      await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(2))
      expect(f.read.mock.calls).toEqual([
        [{ provider, connectionId: firstId }],
        [{ provider, connectionId: firstId }],
      ])
      expect(f.readiness(firstId)).toEqual({ state: 'pending' })
      replacement.resolve(fresh)
      await refresh
      old.resolve({ ...fresh, ready: false, reason: 'Old account' })
      await first
      expect(f.choices(firstId)).toMatchObject({ list: fresh.list, ready: true })
    } finally {
      old.resolve(fresh)
      replacement.resolve(fresh)
      await Promise.all([first, refresh])
    }
  })

  it(`${provider}: a failed credential refresh keeps named rows and drops readiness`, async () => {
    let fail = false
    const f = fixture(provider, async (input) => {
      if (fail && input.connectionId === firstId) throw new Error('Catalogue unavailable')
      return facts(provider, input.connectionId, input.profileId)
    })
    await f.ask(firstId, DEFAULT_PROFILE_ID)
    await f.ask(otherId, 'fern')
    f.lists.forget(DEFAULT_PROFILE_ID, { provider, retainAnswered: true })
    expect(f.readiness(firstId, DEFAULT_PROFILE_ID)).toEqual({ state: 'pending' })
    expect(f.choices(firstId, DEFAULT_PROFILE_ID)).toBeNull()
    expect(f.held(firstId, DEFAULT_PROFILE_ID)?.state).toBe('answered')
    fail = true
    await f.lists.reread(provider)
    expect(f.readiness(firstId, DEFAULT_PROFILE_ID)).toEqual({
      state: 'settled',
      ready: null,
      reason: 'Catalogue unavailable',
    })
    expect(f.choices(firstId, DEFAULT_PROFILE_ID)).toBeNull()
    expect(f.held(firstId, DEFAULT_PROFILE_ID)).toMatchObject({
      list: facts(provider, firstId).list,
    })
    expect(f.choices(otherId, 'fern')?.ready).toBe(true)
    const reads = f.read.mock.calls.length
    await f.ask(firstId, DEFAULT_PROFILE_ID, true)
    expect(f.read).toHaveBeenCalledTimes(reads)
    await f.lists.reread(provider)
    expect(f.read.mock.calls.slice(reads)).toEqual([
      [{ provider, profileId: 'fern', connectionId: otherId }],
    ])
    fail = false
    await f.ask(firstId, DEFAULT_PROFILE_ID)
    expect(f.read).toHaveBeenCalledTimes(reads + 2)
    expect(f.read).toHaveBeenLastCalledWith({
      provider,
      profileId: DEFAULT_PROFILE_ID,
      connectionId: firstId,
    })
    expect(f.choices(firstId, DEFAULT_PROFILE_ID)?.ready).toBe(true)
  })

  it(`${provider}: forgetting one profile retires another profile's old refresh without dropping its newer answer`, async () => {
    const a = pending()
    const oldB = pending()
    const successorB = pending()
    let bReads = 0
    const freshB = facts(provider, otherId, 'fern')
    const current = {
      ...freshB,
      list: {
        ...freshB.list,
        models: freshB.list.models.map((m) => ({ ...m, label: 'Current endpoint B' })),
      },
    }
    const f = fixture(provider, async (input) => {
      if (input.connectionId === firstId) return a.promise
      if (input.connectionId === otherId) {
        bReads++
        return bReads === 1 ? freshB : bReads === 2 ? oldB.promise : successorB.promise
      }
      return facts(provider)
    })
    await f.ask(otherId, 'fern')
    const first = f.ask(firstId)
    const refresh = f.lists.reread()
    let successorRefresh: Promise<void> | undefined
    let joinedBefore: Promise<void> | undefined
    let joinedAfter: Promise<void> | undefined
    try {
      await Promise.resolve()
      await Promise.resolve()
      expect(bReads).toBe(2)
      f.lists.forget(DEFAULT_PROFILE_ID)
      successorRefresh = f.lists.reread()
      await Promise.resolve()
      await Promise.resolve()
      expect(bReads).toBe(3)
      joinedBefore = f.ask(otherId, 'fern')
      const callsBeforeOldAnswer = f.read.mock.calls.length
      oldB.resolve(freshB)
      await refresh
      joinedAfter = f.ask(otherId, 'fern')
      expect(joinedAfter).toBe(joinedBefore)
      let settled = false
      void joinedAfter.then(() => {
        settled = true
      })
      await Promise.resolve()
      expect(settled).toBe(false)
      expect(f.read).toHaveBeenCalledTimes(callsBeforeOldAnswer)
    } finally {
      a.resolve(facts(provider, firstId))
      oldB.resolve(freshB)
      successorB.resolve(current)
      await Promise.all([first, refresh, successorRefresh, joinedBefore, joinedAfter])
    }
    expect(f.held(firstId)).toBeNull()
    expect(f.choices(otherId, 'fern')?.list).toEqual(current.list)
  })
}

for (const provider of ['claude', 'codex'] as const) {
  const signin = `${provider}:sign-in`
  const key = `${provider}:api-key`
  const signedIn = (id?: string): ProviderLaunchChoices => ({
    ...facts(provider, id),
    ready: true,
    defaultConnectionId: signin,
  })

  it(`${provider}: a pending API-key read leaves a working sign-in's readiness and choices as they were`, async () => {
    const keyRead = pending()
    const f = fixture(provider, async (input) =>
      input.connectionId === key ? keyRead.promise : signedIn(input.connectionId),
    )
    await f.ask(signin)
    expect(f.readiness(signin)).toEqual({ state: 'settled', ready: true, reason: null })
    const reading = f.ask(key)
    try {
      expect(f.readiness(key)).toEqual({ state: 'pending' })
      expect(f.readiness(signin)).toEqual({ state: 'settled', ready: true, reason: null })
      expect(f.choices(signin)?.ready).toBe(true)
    } finally {
      keyRead.resolve({ ...signedIn(key), ready: false })
      await reading
    }
    expect(f.readiness(signin)).toEqual({ state: 'settled', ready: true, reason: null })
    expect(f.readiness(key)).toEqual({ state: 'settled', ready: false, reason: null })
  })

  it(`${provider}: a failed API-key read leaves a working sign-in settled on its own answer and recoverable`, async () => {
    let keyFails = true
    const f = fixture(provider, async (input) => {
      if (input.connectionId === key && keyFails) throw new Error('Fictional key route failed.')
      return signedIn(input.connectionId)
    })
    await f.ask(signin)
    await f.ask(key)
    expect(f.readiness(signin)).toEqual({ state: 'settled', ready: true, reason: null })
    expect(f.choices(signin)?.ready).toBe(true)
    expect(f.readiness(key)).toMatchObject({ state: 'settled', ready: null })
    expect(f.held(signin)).not.toHaveProperty('why')
    keyFails = false
    // A read that is not `once` asks again after a failure, and only the key's own state moves.
    await f.ask(key)
    expect(f.readiness(key)).toMatchObject({ state: 'settled', ready: true })
    expect(f.readiness(signin)).toEqual({ state: 'settled', ready: true, reason: null })
  })
}

it.each(['login', 'key', 'connections'] as const)(
  'phone %s notice refreshes an initially unavailable launch answer',
  async (what) => {
    let ready = false
    const f = fixture('codex', async (input) => ({
      ...facts(input.provider, input.connectionId, input.profileId),
      ready,
      list: {
        ...facts(input.provider, input.connectionId, input.profileId).list,
        notAsked: ready ? null : { ok: false as const, reason: 'no-profile' as const },
      },
    }))
    await f.ask()
    expect(f.choices()?.ready).toBe(false)
    let hear!: (message: ProvidersChangedMessage) => void
    const stop = vi.fn()
    const unsubscribe = followLaunchChanges(
      {
        onProvidersChanged(listener) {
          hear = listener
          return stop
        },
      },
      f.lists,
    )
    ready = true
    hear({ what, provider: 'codex' })
    await vi.waitFor(() => expect(f.choices()?.ready).toBe(true))
    expect(f.read).toHaveBeenCalledTimes(2)
    unsubscribe()
    expect(stop).toHaveBeenCalledOnce()
  },
)
