import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type AgentRuntime, startRefusalOf } from '@brobot2/runtime'
import { OpencodeRuntime } from '@brobot2/runtime/opencode'
import { afterEach, expect, it, vi } from 'vitest'
import {
  createConnections,
  opencodeAuth,
  opencodeConnectionInputs,
  opencodeConnectionLaunch,
  ownStandingOf,
} from '../src/main/connections'
import { KeyRefusals } from '../src/main/connections/key-refusals'
import { kindViews, registeredKinds } from '../src/main/connections/kinds'
import { listProviderConnections, resolveProviderConnection } from '../src/main/connections/records'
import { API_KEYS_FILE, ApiKeys } from '../src/main/connections/secrets'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'

const provider = 'opencode'
const localUrl = 'http://127.0.0.1:11434/v1'
const paidUrl = 'https://models.example.invalid/v1'
const localKind = 'opencode-local'
const keyKind = 'opencode-api-key'
const migrations = fileURLToPath(new URL('../src/main/db/migrations', import.meta.url))
const cleanups: (() => void)[] = []

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  for (const cleanUp of cleanups.splice(0)) cleanUp()
})

async function connections() {
  const folder = mkdtempSync(join(tmpdir(), 'endpoint-connections-'))
  const db = openDatabase(join(folder, 'workspace.db'))
  cleanups.push(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })
  applyMigrations(db, migrations)
  const apiKeys = await ApiKeys.open(folder)
  const kinds = registeredKinds({ claude: {}, codex: { paths: {} as never } })
  const face = createConnections({ db, apiKeys, kinds })
  return {
    face,
    apiKeys,
    db,
    folder,
    resolve: (connectionId?: string) =>
      resolveProviderConnection(db, {
        provider,
        keySaved: false,
        ...(connectionId === undefined ? {} : { connectionId }),
        addedKeySaved: (id) => apiKeys.status(provider, id).set,
      }),
  }
}

async function added(
  face: Awaited<ReturnType<typeof connections>>['face'],
  kindId: string,
  name: string,
  fields: Record<string, string>,
) {
  const reply = await face.add({ provider, kindId, name, fields })
  if ('refused' in reply) throw new Error(reply.refused)
  return reply.connection
}

it('names who supplies the paid endpoint address', () => {
  const kinds = registeredKinds({ claude: {}, codex: { paths: {} as never } })
  const paid = kindViews(kinds, provider).find(({ id }) => id === keyKind)!
  expect(paid.fields.find(({ name }) => name === 'baseUrl')).toMatchObject({
    label: 'Address from your provider',
    placeholder: 'https://api.deepseek.com',
  })
})

it('leaves a paid endpoint check cost unstated without changing other kinds', () => {
  const kinds = registeredKinds({ claude: {}, codex: { paths: {} as never } })
  const endpoints = kindViews(kinds, provider)
  expect(endpoints.find(({ id }) => id === keyKind)).toHaveProperty('checkCostUnsaid', true)
  expect(endpoints.find(({ id }) => id === localKind)).not.toHaveProperty('checkCostUnsaid')
  expect(kindViews(kinds, 'codex').find(({ id }) => id === 'codex-api-key')).not.toHaveProperty(
    'checkCostUnsaid',
  )
})

it('offers a local endpoint with no key and picks it without a subscription', async () => {
  const { face, resolve } = await connections()
  const kinds = face.kinds(provider)
  expect(kinds.map(({ id, signIn, connectionId }) => [id, signIn, connectionId])).toEqual([
    [localKind, false, undefined],
    [keyKind, false, undefined],
  ])
  expect(kinds[0]?.fields.map(({ name, secret }) => [name, secret])).toEqual([['baseUrl', false]])
  expect(kinds[1]?.fields.map(({ name, secret }) => [name, secret])).toEqual([
    ['baseUrl', false],
    ['key', true],
  ])
  expect(() => resolve()).toThrow('unavailable')
  const local = await added(face, localKind, 'Fictional local models', { baseUrl: localUrl })
  expect(resolve()).toMatchObject({ id: local.id, baseUrl: localUrl, authMethod: 'none' })
  expect(face.list(provider)).toEqual([
    expect.objectContaining({ id: local.id, kind: localKind, fields: { baseUrl: localUrl } }),
  ])
})

it('answers the provider-only key read without a synthetic built-in key connection', async () => {
  const { face } = await connections()
  await expect(face.keys.status(provider)).resolves.toEqual({
    provider,
    set: false,
    setAt: null,
    inUse: false,
  })
  await expect(face.keys.status(provider, 'missing-endpoint')).rejects.toThrow('unavailable')
})

it.each(['claude', 'codex'] as const)('adds a %s key through its declared kind', async (of) => {
  const { face, apiKeys } = await connections()
  const reply = await face.add({
    provider: of,
    kindId: `${of}-api-key`,
    name: `Fictional ${of} endpoint`,
    fields: { key: `fictional-${of}-key` },
  })
  if ('refused' in reply) throw new Error(reply.refused)
  expect(reply.connection.authMethod).toBe('api-key')
  expect((await apiKeys.current(of, reply.connection.id))?.key).toBe(`fictional-${of}-key`)
})

it('keeps endpoint keys and route changes scoped to the selected record', async () => {
  const { face, apiKeys, resolve } = await connections()
  const first = await added(face, keyKind, 'Fictional first endpoint', {
    baseUrl: paidUrl,
    key: 'fictional-first-key',
  })
  const second = await added(face, keyKind, 'Fictional second endpoint', {
    baseUrl: paidUrl,
    key: 'fictional-second-key',
  })
  expect(resolve().id).toBe(first.id)
  const firstRevision = face.revision(provider, first.id)
  const secondRevision = face.revision(provider, second.id)
  await face.update(first.id, {
    provider,
    fields: { baseUrl: 'https://new.example.invalid/v1', key: 'fictional-replacement' },
  })
  expect(resolve(first.id).baseUrl).toBe('https://new.example.invalid/v1')
  expect(resolve(second.id).baseUrl).toBe(paidUrl)
  expect(face.revision(provider, first.id)).toBeGreaterThan(firstRevision)
  expect(face.revision(provider, second.id)).toBe(secondRevision)
  expect((await apiKeys.current(provider, first.id))?.key).toBe('fictional-replacement')
  expect((await apiKeys.current(provider, second.id))?.key).toBe('fictional-second-key')
  await face.keys.forget(provider, first.id)
  expect(resolve().id).toBe(second.id)
  expect((await apiKeys.current(provider, second.id))?.key).toBe('fictional-second-key')
})

it('keeps the keyed default when its saved key cannot be read', async () => {
  const { face, folder, apiKeys, resolve } = await connections()
  const keyed = await added(face, keyKind, 'Fictional keyed endpoint', {
    baseUrl: paidUrl,
    key: 'fictional-key',
  })
  await added(face, localKind, 'Fictional local endpoint', { baseUrl: localUrl })
  expect(resolve().id).toBe(keyed.id)
  writeFileSync(join(folder, API_KEYS_FILE), 'invalid fictional key file')
  await apiKeys.refreshStatus(provider, keyed.id)
  expect(resolve().id).toBe(keyed.id)
  expect(face.list(provider).find(({ id }) => id === keyed.id)?.status.state).toBe('unknown')
})

it('removes only the new endpoint when its key cannot be saved', async () => {
  const { face, apiKeys, resolve } = await connections()
  const kept = await added(face, keyKind, 'Fictional kept endpoint', {
    baseUrl: paidUrl,
    key: 'fictional-kept-key',
  })
  vi.spyOn(apiKeys, 'set').mockResolvedValueOnce('Fictional key write failed.')
  await expect(
    face.add({
      provider,
      kindId: keyKind,
      name: 'Fictional failed endpoint',
      fields: { baseUrl: paidUrl, key: 'fictional-failed-key' },
    }),
  ).resolves.toEqual({ refused: 'Fictional key write failed.' })
  expect(face.list(provider).map(({ id }) => id)).toEqual([kept.id])
  expect(resolve().id).toBe(kept.id)
  expect((await apiKeys.current(provider, kept.id))?.key).toBe('fictional-kept-key')
})

it('lists models for a key check and prepares each runtime with its own inputs', async () => {
  const { face, apiKeys, resolve } = await connections()
  const local = await added(face, localKind, 'Fictional local endpoint', { baseUrl: localUrl })
  const first = await added(face, keyKind, 'Fictional first endpoint', {
    baseUrl: paidUrl,
    key: 'fictional-first-key',
  })
  const second = await added(face, keyKind, 'Fictional second endpoint', {
    baseUrl: 'https://other.example.invalid/v1',
    key: 'fictional-second-key',
  })
  const requests = vi
    .fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockImplementation(async () => Response.json({ data: [{ id: 'fictional-model' }] }))
  vi.stubGlobal('fetch', requests)
  expect((await face.keys.check(provider, first.id)).said.ok).toBe(true)
  expect((await face.keys.check(provider, second.id)).said.ok).toBe(true)
  expect(
    requests.mock.calls.map(([url, init]) => [url, new Headers(init.headers).get('authorization')]),
  ).toEqual([
    [`${paidUrl}/models`, 'Bearer fictional-first-key'],
    ['https://other.example.invalid/v1/models', 'Bearer fictional-second-key'],
  ])
  requests.mockResolvedValueOnce(Response.json({ data: [] }))
  expect((await face.keys.check(provider, first.id)).said.ok).toBe(false)

  const keys = opencodeConnectionInputs(apiKeys)
  const keyFor = vi.fn(keys.keyFor)
  const prepareFolder = async () => 'fictional-shared-profile-folder'
  const runtimeFor = vi.fn(() => ({}) as AgentRuntime)
  const launch = opencodeConnectionLaunch(
    {
      managedRoot: 'fictional-managed-root',
      defaultProfile: 'fern',
      homeOf: () => 'fictional-shared-profile-folder',
      profiles: () => ['fern'],
      assertMayOpen: () => {},
    },
    prepareFolder,
    { keyFor },
    runtimeFor,
  )
  for (const { id } of [first, local, second]) await launch('fern', resolve(id))
  expect(keyFor.mock.calls).toEqual([[first.id], [second.id]])
  expect(runtimeFor.mock.calls).toEqual([
    [
      expect.objectContaining({
        connectionId: first.id,
        start: { baseUrl: paidUrl, apiKey: 'fictional-first-key' },
      }),
    ],
    [expect.objectContaining({ connectionId: local.id, start: { baseUrl: localUrl } })],
    [
      expect.objectContaining({
        connectionId: second.id,
        start: { baseUrl: 'https://other.example.invalid/v1', apiKey: 'fictional-second-key' },
      }),
    ],
  ])
})

it.each([
  [localUrl, "Couldn't reach Ollama. Open it, then press Check again."],
  ['http://localhost:11434/v1', "Couldn't reach Ollama. Open it, then press Check again."],
  [
    'http://192.0.2.7:11434/v1',
    "Couldn't reach Ollama at 192.0.2.7:11434. Check that it's running, then press Check again.",
  ],
])('says the Ollama at %s is ready only while it answers', async (baseUrl, reason) => {
  const { face, resolve } = await connections()
  const { id } = await added(face, localKind, 'Fictional local endpoint', { baseUrl })
  const auth = opencodeAuth({ homeOf: () => 'fictional-profile-folder' } as never)
  const looks = () => auth.check('fern', undefined, resolve(id))
  const server = vi.fn<typeof fetch>().mockRejectedValue(new Error('refused'))
  vi.stubGlobal('fetch', server)
  expect(await looks()).toEqual({ state: 'unknown', reason, server: 'cannot-connect' })

  server.mockResolvedValue(Response.json({ data: [] }))
  expect(await looks()).toEqual({
    state: 'unknown',
    reason: 'Ollama has no models yet. Download one, then press Check again.',
    server: 'cannot-connect',
  })
  server.mockResolvedValue(Response.json({ data: [{ id: 'fictional-model' }] }))
  expect(await looks()).toMatchObject({ state: 'usable' })
  server.mockResolvedValue(new Response('', { status: 500 }))
  expect(await looks()).not.toHaveProperty('server')
})

it.each([
  { kindId: localKind, key: undefined, checked: 'unknown', byItsConnection: true },
  { kindId: keyKind, key: 'fictional-key', checked: 'usable', byItsConnection: false },
])(
  'a start that $kindId refuses is its connection’s only where a check sees the same',
  async ({ kindId, key, checked, byItsConnection }) => {
    const { face, apiKeys, resolve } = await connections()
    const { id } = await added(face, kindId, 'Fictional', {
      baseUrl: localUrl,
      ...(key && { key }),
    })
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new Error('refused')))
    const auth = opencodeAuth({ homeOf: () => 'fictional-profile-folder' } as never)
    const own = await ownStandingOf(resolve(id), apiKeys, new KeyRefusals())
    const standing = own?.auth ?? (await auth.check('fern', undefined, resolve(id)))
    expect(standing.state).toBe(checked)

    const start = { baseUrl: localUrl, ...(key && { apiKey: key }) }
    const refused = await new OpencodeRuntime('/fictional/opencode', start)
      .listModels({ providerHome: 'fictional-profile-folder' })
      .catch((error: unknown) => error)
    expect(startRefusalOf(refused)?.byItsConnection).toBe(byItsConnection)
  },
)

it.each([
  ['192.0.2.7:11434', 'http://192.0.2.7:11434/v1'],
  ['localhost', 'http://localhost:11434/v1'],
  ['build-box/v1', 'http://build-box:11434/v1'],
  ['build-box:8080', 'http://build-box:8080/v1'],
  ['build-box:80', 'http://build-box/v1'],
  ['build-box/ollama', 'http://build-box/ollama'],
  ['[::1]', 'http://[::1]:11434/v1'],
  ['http://build-box', 'http://build-box/v1'],
  ['http:/build-box:11434', 'http://build-box:11434/v1'],
  ['build-box:11434/v1', 'http://build-box:11434/v1'],
  [' http://192.0.2.7:11434/ ', 'http://192.0.2.7:11434/v1'],
  ['http://192.0.2.7:11434/v1/', 'http://192.0.2.7:11434/v1'],
  ['https://models.example.test:8443', 'https://models.example.test:8443/v1'],
  ['https://models.example.test/bakery/v1', 'https://models.example.test/bakery/v1'],
])('saves the Ollama address %s as %s, now and when it is changed', async (typed, saved) => {
  const { face } = await connections()
  const { id } = await added(face, localKind, 'Fictional local endpoint', { baseUrl: typed })
  const shown = () => face.list(provider).find((one) => one.id === id)?.fields?.baseUrl
  expect(shown()).toBe(saved)
  await face.update(id, { fields: { baseUrl: localUrl } })
  await face.update(id, { fields: { baseUrl: typed } })
  expect(shown()).toBe(saved)
})

it('leaves the address of an endpoint with a key as it is typed', async () => {
  const { face } = await connections()
  const paid = (baseUrl: string) =>
    added(face, 'opencode-api-key', 'Fictional endpoint', { baseUrl, key: 'fictional-key' })
  await expect(paid('models.example.test/v1')).rejects.toThrow('URL')
  await paid('https://models.example.test')
  expect(face.list(provider)[0]?.fields?.baseUrl).toBe('https://models.example.test')
})

it('keeps an SSH execution host on its existing route and validates model URLs separately', async () => {
  const { db, face } = await connections()
  const server = face.addServer({ provider: 'codex', name: 'Fictional server', host: 'build-box' })
  expect(server.host).toBe('build-box')
  expect(server.fields).toBeUndefined()
  await expect(
    added(face, localKind, 'Fictional invalid endpoint', { baseUrl: 'ftp://build-box' }),
  ).rejects.toThrow('URL')
  expect(face.list(provider)).toEqual([])
  expect(listProviderConnections(db, 'codex')).toContainEqual(
    expect.objectContaining({ id: server.id, sshHost: 'build-box', authMethod: 'sign-in' }),
  )
})

it('accepts kind-declared endpoint fields through the existing desktop commands', async () => {
  const { runtimeCommandSchema } = await import('../src/main/runtime/ipc-schemas')
  const fields = { baseUrl: localUrl }
  const add = {
    kind: 'addProviderConnection',
    provider,
    kindId: localKind,
    name: 'Fictional local endpoint',
    fields,
  }
  expect(runtimeCommandSchema.parse(add)).toEqual(add)
  expect(
    runtimeCommandSchema.parse({
      kind: 'updateProviderConnection',
      provider,
      connectionId: 'fictional-endpoint',
      name: add.name,
      description: null,
      fields,
    }),
  ).toMatchObject({ fields })
  expect(
    runtimeCommandSchema.parse({
      kind: 'addProviderConnection',
      provider: 'codex',
      name: 'Fictional Codex',
      kindId: 'codex-api-key',
      fields: { key: 'fictional-key' },
    }),
  ).toHaveProperty('fields.key', 'fictional-key')
})
