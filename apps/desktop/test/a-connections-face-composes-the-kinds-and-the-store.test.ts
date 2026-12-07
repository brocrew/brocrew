import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuthState } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import { aServiceWorld } from './helpers/a-service-world'
import { createConnections } from '../src/main/connections/index'
import { deriveProviderHome } from '../src/main/connections/folders'
import { kindViews, registeredKinds, type RegisteredKind } from '../src/main/connections/kinds'
import { API_KEYS_FILE, ApiKeys } from '../src/main/connections/secrets'

const usable: AuthState = {
  state: 'usable',
  login: 'account',
  loginBehindTheKey: true,
  expiresAt: null,
}

/** The face over a real workspace database and key file, with stand-in kinds. */
async function aFace(options: { held?: boolean; refusal?: string } = {}) {
  const world = aServiceWorld()
  const apiKeys = await ApiKeys.open(world.folder)
  const kinds: readonly RegisteredKind[] = [
    {
      held: () => options.held ?? true,
      kind: {
        id: 'claude-subscription',
        provider: 'claude',
        label: 'Subscription',
        fields: [],
        prepare: async () => ({ login: true }),
        check: async () => usable,
        signIn: async () =>
          ({ url: 'fictional', completed: Promise.resolve({ state: usable }) }) as never,
      },
    },
    {
      checkKey: async () =>
        options.refusal === undefined ? { ok: true } : { ok: false, reason: options.refusal },
      kind: {
        id: 'claude-api-key',
        provider: 'claude',
        label: 'API key',
        fields: [{ name: 'key', label: 'API key', secret: true }],
        prepare: async (owned) => {
          const key = await owned.secret()
          if (key === null) throw new Error('No key is saved.')
          return { key }
        },
        check: async () => ({ state: 'unknown', reason: 'Fictional' }),
      },
    },
  ]
  const makeFolder = vi.fn(
    async (provider: Provider, profile: string) => `/made/${profile}/${provider}`,
  )
  const face = createConnections({
    db: world.db,
    apiKeys,
    kinds,
    folderOf: (provider, profile) => `/path/${profile}/${provider}`,
    makeFolder,
    defaultProfile: 'brobot',
  })
  return { face, apiKeys, makeFolder, folder: world.folder, close: () => world.cleanUp() }
}

const KEY = 'claude:api-key'
const add = { provider: 'claude' as const, kind: 'claude-api-key', name: 'Second' }

describe('the one program folder', () => {
  it('is the profile’s provider folder, whichever connection runs there', () => {
    expect(deriveProviderHome('/data', { profileId: 'fern', provider: 'codex' })).toBe(
      join('/data', 'provider-homes', 'default', 'fern', 'codex'),
    )
  })
})

describe('the registered kinds', () => {
  it('are each provider’s subscription and key, made without reading anything', () => {
    const kinds = registeredKinds({ claude: {}, codex: { paths: {} as never } })
    expect(
      (['claude', 'codex'] as const).flatMap((provider) =>
        kindViews(kinds, provider).map((one) => [one.id, one.signIn, one.connectionId]),
      ),
    ).toEqual([
      ['claude-subscription', false, 'claude:sign-in'],
      ['claude-api-key', false, 'claude:api-key'],
      ['codex-subscription', true, 'codex:sign-in'],
      ['codex-api-key', false, 'codex:api-key'],
    ])
  })
})

describe('the Connections face', () => {
  const faces: Awaited<ReturnType<typeof aFace>>[] = []
  const opened = async (options?: Parameters<typeof aFace>[0]) => {
    const made = await aFace(options)
    faces.push(made)
    return made
  }
  afterEach(async () => {
    vi.restoreAllMocks()
    for (const one of faces.splice(0)) await one.close()
  })

  it('lists only set-up connections, as data without key-or-sign-in facts', async () => {
    const f = await opened()
    expect(f.face.list('claude').map((one) => [one.id, one.kind, one.status.state])).toEqual([
      ['claude:sign-in', 'claude-subscription', 'unknown'],
    ])
    expect(await f.face.check('claude:sign-in')).toEqual({ state: 'usable', expiresAt: null })
    await f.apiKeys.set('claude', 'sk-fictional')
    expect(
      f.face.list('claude').map((one) => [one.id, one.status.state, one.savedAt === undefined]),
    ).toEqual([
      ['claude:sign-in', 'usable', true],
      [KEY, 'unknown', false],
    ])
    expect((await opened({ held: false })).face.list('claude')).toEqual([])
  })

  it('signs in a connection that is not set up, through the id its kind carries', async () => {
    const f = await opened({ held: false })
    const [subscription] = f.face.kinds('claude')
    expect(subscription).toMatchObject({ signIn: true, connectionId: 'claude:sign-in' })
    const flow = await f.face.signIn(subscription!.connectionId!)
    expect((await flow.completed).state).toEqual({ state: 'usable', expiresAt: null })
    expect(f.makeFolder).toHaveBeenCalledWith('claude', 'brobot')
    expect(f.face.kinds('codex')).toEqual([])
  })

  it('saves an added key without asking the provider, prepares on it, and removes it', async () => {
    const f = await opened({ refusal: 'Key refused.' })
    const added = await f.face.add({ ...add, fields: { key: 'sk-fictional-second' } })
    expect(f.face.list('claude').map((one) => one.id)).toContain(added.id)
    expect(await f.face.prepare(added.id, 'fern')).toEqual({
      connectionId: added.id,
      revision: 1,
      folder: '/made/fern/claude',
      start: { key: 'sk-fictional-second' },
    })
    await f.face.remove(added.id)
    expect(f.face.list('claude').map((one) => one.id)).not.toContain(added.id)
    await expect(f.face.prepare(added.id, 'fern')).rejects.toThrow('unavailable')
  })

  it('keeps nothing of an added connection whose key is not saved, and adds keys only', async () => {
    const f = await opened()
    vi.spyOn(f.apiKeys, 'set').mockResolvedValue('Not saved.')
    await expect(f.face.add({ ...add, fields: { key: 'sk-fictional' } })).rejects.toThrow(
      'Not saved.',
    )
    expect(f.face.list('claude').map((one) => one.id)).toEqual(['claude:sign-in'])
    await expect(f.face.add({ ...add, kind: 'claude-subscription', fields: {} })).rejects.toThrow(
      'unavailable',
    )
  })

  it('checks a key connection’s own saved key when asked, and says when it can’t be read', async () => {
    const f = await opened({ refusal: 'Key refused.' })
    expect(await f.face.check(KEY)).toEqual({ state: 'absent', reason: 'No key is saved.' })
    await f.apiKeys.set('claude', 'sk-fictional')
    expect(await f.face.check(KEY)).toEqual({ state: 'unknown', reason: 'Key refused.' })
    const status = f.apiKeys.status('claude')
    vi.spyOn(f.apiKeys, 'status').mockReturnValue({
      ...status,
      unreadableReason: 'Can’t read the key.',
    })
    expect(f.face.list('claude').at(-1)?.status).toEqual({
      state: 'unknown',
      reason: 'Can’t read the key.',
    })
  })

  it('says an unreadable key file on key connections only, and makes no folder for them', async () => {
    const f = await opened()
    await f.apiKeys.set('claude', 'sk-fictional')
    writeFileSync(join(f.folder, API_KEYS_FILE), 'not json')
    await f.apiKeys.refreshStatus('claude')
    expect(f.face.list('claude').map((one) => [one.id, one.status.state])).toEqual([
      ['claude:sign-in', 'unknown'],
      [KEY, 'unknown'],
    ])
    const [subscription, key] = f.face.list('claude')
    expect(subscription!.status).toEqual({ state: 'unknown', reason: 'Not checked yet.' })
    expect(key!.status).not.toEqual(subscription!.status)
    await expect(f.face.prepare(KEY, 'fern')).rejects.toThrow()
    expect(f.makeFolder).not.toHaveBeenCalled()
  })

  it('writes neither name nor key when the typed key is not one', async () => {
    const f = await opened()
    await f.apiKeys.set('claude', 'sk-fictional')
    const before = f.face.list('claude').at(-1)!.name
    await expect(
      f.face.update(KEY, { name: 'Work', fields: { key: 'two words' } }),
    ).rejects.toThrow('without spaces')
    expect(f.face.list('claude').at(-1)!.name).toBe(before)
    await f.face.update(KEY, { name: 'Work', fields: { key: 'sk-next' } })
    expect([f.face.list('claude').at(-1)!.name, await f.apiKeys.read('claude')]).toEqual([
      'Work',
      'sk-next',
    ])
    expect(f.face.folder(KEY, 'fern')).toBe('/path/fern/claude')
  })

  it('raises only its connection’s revision when a sign-in finishes', async () => {
    const f = await opened()
    await (
      await f.face.signIn('claude:sign-in')
    ).completed
    expect((await f.face.prepare('claude:sign-in', 'fern')).revision).toBe(1)
    await expect(f.face.signIn(KEY)).rejects.toThrow('unavailable')
    expect(f.face.revision('claude', 'claude:sign-in')).toBe(1)
    // No connection named means the built-in key connection.
    expect(f.face.revision('claude')).toBe(0)
    await f.apiKeys.set('codex', 'sk-fictional-other')
    expect(f.face.revision('claude')).toBe(0)
    await f.apiKeys.set('claude', 'sk-fictional')
    expect(f.face.revision('claude')).toBe(1)
  })
})
