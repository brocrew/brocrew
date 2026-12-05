import { afterEach, describe, expect, it } from 'vitest'
import { aServiceWorld } from './helpers/a-service-world'
import { createConnections } from '../src/main/connections/index'
import { registeredKinds, type RegisteredKind } from '../src/main/connections/kinds'
import { ApiKeys } from '../src/main/connections/secrets'
import type { ApiKeyCheck } from '../src/shared/runtime-ipc'

const KEY = 'sk-fictional-fern' // gitleaks:allow — a made-up key
const UNPAID: ApiKeyCheck = { ok: false, reason: 'No credit.', cannotPay: true }
const ANSWERED: ApiKeyCheck = { ok: true, answeredARequest: true }
const BUILT_IN = 'claude:api-key'

const worlds: ReturnType<typeof aServiceWorld>[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.cleanUp()
})

/** The face over a real database and key file; `ask` is the provider's answer about a key. */
async function aFace() {
  const world = aServiceWorld()
  worlds.push(world)
  const apiKeys = await ApiKeys.open(world.folder)
  const asked: string[] = []
  const provider = { answer: ANSWERED, meanwhile: async () => {} }
  const kinds: readonly RegisteredKind[] = registeredKinds({
    claude: {},
    codex: { paths: {} as never },
  }).map((one) => ({
    ...one,
    held: () => true,
    ...(one.checkKey === undefined
      ? {}
      : {
          checkKey: async (key: string) => {
            asked.push(key)
            await provider.meanwhile()
            return provider.answer
          },
        }),
  }))
  const face = createConnections({
    db: world.db,
    apiKeys,
    kinds,
    folderOf: (name, profile) => `/path/${profile}/${name}`,
    makeFolder: async (name, profile) => `/made/${profile}/${name}`,
    defaultProfile: 'brobot',
    now: () => 7,
  })
  return { world, face, keys: face.keys, apiKeys, asked, provider }
}

describe('a key command names a connection, the built-in key one when it names none', () => {
  it('saves, says and forgets the key', async () => {
    const f = await aFace()
    const saved = await f.keys.set('claude', KEY)
    expect(saved).toMatchObject({ connectionId: BUILT_IN, status: { set: true, inUse: true } })
    expect(await f.keys.status('claude')).toMatchObject({ set: true })
    const forgotten = await f.keys.forget('claude')
    expect(forgotten).toMatchObject({ connectionId: BUILT_IN, status: { set: false } })
  })

  it('moves what ran on the first key off its row, so the next key never reaches it', async () => {
    const f = await aFace()
    await f.keys.set('claude', KEY)
    f.world.store.create({
      id: 'fictional-on-the-first-key',
      provider: 'claude',
      cwd: f.world.folder,
      approvalMode: 'ask',
      profileId: 'fern',
      connectionId: BUILT_IN,
    })
    expect(await f.keys.forget('claude')).toMatchObject({ movedItsRecords: true })
    await f.keys.set('claude', 'sk-fictional-willow')
    expect(f.world.store.connectionOf('fictional-on-the-first-key')).not.toBe(BUILT_IN)
  })

  it('keeps an added connection’s records when only its key goes', async () => {
    const f = await aFace()
    const added = await f.keys.add({ provider: 'claude', name: 'Work', key: KEY })
    const { id } = (added as { connection: { id: string } }).connection
    expect(await f.keys.forget('claude', id)).not.toHaveProperty('movedItsRecords')
    expect(f.face.list('claude').map((one) => one.id)).toContain(id)
  })

  it('says why a key was not kept', async () => {
    const f = await aFace()
    expect(await f.keys.set('claude', 'two words')).toMatchObject({
      refused: 'Paste the key without spaces.',
      status: { set: false },
    })
  })

  it('refuses a connection that takes no key', async () => {
    const f = await aFace()
    await expect(f.keys.set('claude', KEY, 'claude:sign-in')).rejects.toThrow(
      'This connection takes no key.',
    )
  })

  it('adds a key connection, and leaves none behind when its key is not kept', async () => {
    const f = await aFace()
    const ids = () => f.face.list('claude').map((one) => one.id)
    const before = ids()
    expect(await f.keys.add({ provider: 'claude', name: 'Work', key: 'two words' })).toEqual({
      refused: 'Paste the key without spaces.',
    })
    expect(ids()).toEqual(before)
    const added = await f.keys.add({ provider: 'claude', name: 'Work', key: KEY })
    expect(added).toMatchObject({ connection: { name: 'Work', authMethod: 'api-key' } })
    const { id } = (added as { connection: { id: string } }).connection
    // A command that means another provider's connection changes nothing.
    await expect(f.face.update(id, { provider: 'codex', name: 'Other' })).rejects.toThrow(
      'unavailable',
    )
    await expect(f.face.remove(id, 'codex')).rejects.toThrow('unavailable')
    expect(ids()).toContain(id)
  })
})

describe('what a check learns of the key’s account is kept with the connection', () => {
  it('marks an account that cannot pay, and clears it once a request is answered', async () => {
    const f = await aFace()
    await f.keys.set('claude', KEY)
    f.provider.answer = UNPAID
    expect(await f.keys.check('claude')).toEqual({ said: UNPAID, changed: true })
    expect(f.asked).toEqual([KEY])
    expect(await f.keys.status('claude')).toMatchObject({
      refusedForBilling: { at: 7, aLoginRunsWithoutIt: expect.any(Boolean) },
    })
    f.provider.answer = ANSWERED
    expect(await f.keys.check('claude')).toEqual({ said: ANSWERED, changed: true })
    expect((await f.keys.status('claude')).refusedForBilling).toBeUndefined()
  })

  it('keeps nothing of an answer about a key replaced meanwhile', async () => {
    const f = await aFace()
    await f.keys.set('claude', KEY)
    f.provider.answer = UNPAID
    f.provider.meanwhile = async () => {
      await f.keys.set('claude', 'sk-fictional-willow')
    }
    expect(await f.keys.check('claude')).toEqual({ said: UNPAID, changed: false })
    expect((await f.keys.status('claude')).refusedForBilling).toBeUndefined()
  })

  it('lets go of a refusal when the key is saved again or forgotten', async () => {
    const f = await aFace()
    await f.keys.set('claude', KEY)
    f.keys.refusals.note(BUILT_IN, f.apiKeys.status('claude').setAt!, 'rejected', 7)
    expect(await f.keys.status('claude')).toMatchObject({ rejected: true })
    await f.keys.set('claude', KEY)
    expect(f.keys.refusals.holds(BUILT_IN)).toBe(false)
  })

  it('asks no provider about a connection with no saved key', async () => {
    const f = await aFace()
    const { said, changed } = await f.keys.check('claude')
    expect(said).toMatchObject({ ok: false })
    expect(changed).toBe(false)
    expect(f.asked).toEqual([])
  })
})
