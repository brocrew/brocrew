import { afterEach, expect, it, vi } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { ProviderVersion } from '@brobot2/runtime/provider-module'
import {
  ProviderConnectionUnavailable,
  providerRecord,
  type Provider,
  type ProviderConnection,
} from '@brobot2/shared'
import { RuntimeHost, type TestHostDeps as RuntimeHostDeps } from './helpers/test-host'
import { NULL_SESSION_STORE } from './lib/null-session-store'
import { DEFAULT_PROFILE_ID } from '../src/shared/runtime-ipc'
import type { ModelList, ModelCatalogue } from '../src/shared/model-choice-contracts'
import { fixtureProviderConfig, neutralHostDeps, RecordingSink } from './lib/host-fixture'
import { executeRuntimeCommand, runtimeCommandSchema } from '../src/main/runtime/ipc'
import { providerVersionFromModules, providerVersionsFromModules } from '../src/main/providers'
import type { ProviderAuthOps } from '../src/main/connections/homes'
import { unstartedProviderModules } from './helpers/unstarted-provider-modules'
import { withADoor } from './helpers/a-door'

const hosts: RuntimeHost[] = []
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.closeAll()))
  vi.restoreAllMocks()
})

function connection(provider: Provider, id: string): ProviderConnection {
  return {
    id,
    provider,
    name: id,
    authMethod: 'sign-in',
    credentialSource: 'provider-sign-in',
    enabled: true,
  }
}

function version(value: string): ProviderVersion {
  return {
    version: value,
    program: {
      standing: 'tested',
      from: 'carried',
      path: '/fictional/program',
      version: value,
      tested: null,
      said: value,
      help: null,
      update: null,
      others: [],
      updatedFrom: null,
    },
  }
}

/** Version services that record each call, bound into real provider modules for one provider's connection. */
function boundVersionServices(provider: Provider) {
  const unread = vi.fn((): never => {
    throw new Error('No native lookup')
  })
  const modules = unstartedProviderModules(unread, '/fictional').modules
  const row = connection(provider, 'fictional-endpoint-a')
  const services = providerRecord((p) => ({
    ownProvider: p,
    version: vi.fn(function (this: { ownProvider: Provider }, selected?: ProviderConnection) {
      return Promise.resolve(version(`${this.ownProvider}:${selected?.id ?? 'local'}`))
    }),
  }))
  const bound = providerRecord((p) => ({ ...modules[p], program: services[p] }))
  return { unread, row, services, bound }
}

function fixture(
  provider: Provider,
  useModule = true,
  auth?: ProviderAuthOps,
  bound?: Pick<RuntimeHostDeps, 'providerVersion' | 'providerVersions'>,
) {
  const a = connection(provider, 'fictional-endpoint-a')
  const b = connection(provider, 'fictional-endpoint-b')
  const legacy = connection(provider, `${provider}:sign-in`)
  const names = { [a.id]: 'a-1', [b.id]: 'b-1' }
  const versions = { [a.id]: '1', [b.id]: '7' }
  const resolve = vi.fn((asked: Provider, id?: string | null) => {
    if (asked !== provider) return connection(asked, `${asked}:sign-in`)
    if (id === undefined || id === null || id === legacy.id) return legacy
    if (id === `${provider}:api-key`) return connection(provider, id)
    if (id === a.id || id === 'Endpoint A') return a
    if (id === b.id) return b
    throw new ProviderConnectionUnavailable()
  })
  const readVersions = vi.fn(async (row?: ProviderConnection) =>
    providerRecord((p) => version(p === row?.provider ? (versions[row.id] ?? '0') : 'local')),
  )
  const prepare = vi.fn(async (p: Provider, _profile: string, row?: ProviderConnection) => {
    const runtime = new FakeRuntime(p)
    vi.spyOn(runtime, 'listModels').mockResolvedValue([
      {
        id: row === undefined ? 'local-model' : (names[row.id] ?? 'local-model'),
        label: 'Fictional model',
        isDefault: true,
      },
    ])
    return { home: '/fictional/home', runtime }
  })
  const prepareHome = vi.fn(
    (_p: Provider, _profile: string, id?: string) => `/fictional/${id ?? 'legacy'}`,
  )
  const host = new RuntimeHost(
    withADoor({
      ...neutralHostDeps(() => '/fictional'),
      store: NULL_SESSION_STORE,
      readProviderConfig: fixtureProviderConfig,
      listProfiles: () => [DEFAULT_PROFILE_ID, 'fern'],
      resolveCwd: () => '/fictional/work',
      newSessionId: () => 'fictional-unused-session',
      createRuntime: (p) => new FakeRuntime(p),
      prepareProviderHome: prepareHome,
      providerHomePath: () => '/fictional/home',
      ...(useModule ? { prepareProviderLaunch: prepare } : {}),
      connectionFor: resolve,
      listConnections: () => [legacy, a, b],
      providerVersions: readVersions,
      providerVersion: async (row: ProviderConnection) => (await readVersions(row))[row.provider],
      ...bound,
      ...(auth === undefined ? {} : { providerAuth: auth }),
    }),
  )
  hosts.push(host)
  const read: (p: Provider, profile: string, id?: string) => Promise<ModelList> =
    host.modelList.bind(host)
  const choices: (
    p: Provider,
    profile: string,
    id?: string,
  ) => ReturnType<RuntimeHost['providerLaunchChoices']> = host.providerLaunchChoices.bind(host)
  return {
    host,
    read,
    choices,
    a,
    b,
    legacy,
    names,
    versions,
    resolve,
    readVersions,
    prepare,
    prepareHome,
  }
}

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: the host qualifies aliases and reads models and versions for that endpoint`, async () => {
    const f = fixture(provider)
    const legacy = await f.read(provider, DEFAULT_PROFILE_ID)
    expect(legacy.models.map((row) => row.id)).toEqual(['local-model'])
    const first = await f.read(provider, DEFAULT_PROFILE_ID, 'Endpoint A')
    expect(first.models.map((row) => row.id)).toEqual(['a-1'])
    expect(f.readVersions).toHaveBeenCalledExactlyOnceWith(f.a)
    expect(f.prepare).toHaveBeenLastCalledWith(provider, DEFAULT_PROFILE_ID, f.a)
    expect((await f.read(provider, 'fern', f.b.id)).models.map((row) => row.id)).toEqual(['b-1'])
    f.names[f.a.id] = 'a-2'
    f.versions[f.a.id] = '2'
    expect((await f.read(provider, 'fern', f.a.id)).models.map((row) => row.id)).toEqual(['a-2'])
    expect(
      (await f.read(provider, DEFAULT_PROFILE_ID, f.b.id)).models.map((row) => row.id),
    ).toEqual(['b-1'])
    expect(f.prepare.mock.calls.map((call) => call[2]?.id)).toEqual([
      f.legacy.id,
      f.a.id,
      f.b.id,
      f.a.id,
    ])
    const before = f.prepare.mock.calls.length
    expect((await f.read(provider, DEFAULT_PROFILE_ID)).models).toEqual(legacy.models)
    expect(f.prepare).toHaveBeenCalledTimes(before)
  })

  it(`${provider}: a named catalogue read asks only its own provider's version service`, async () => {
    const unread = vi.fn((): never => {
      throw new Error('No native lookup')
    })
    const modules = unstartedProviderModules(unread, '/fictional').modules
    const services = providerRecord((p) => ({
      version: vi.fn(async (selected?: ProviderConnection) =>
        version(`${p}:${selected?.id ?? 'local'}`),
      ),
    }))
    const bound = providerRecord((p) => ({ ...modules[p], program: services[p] }))
    const f = fixture(provider, true, undefined, {
      providerVersions: providerVersionsFromModules(bound),
      providerVersion: (selected) => services[selected.provider].version(selected),
    })
    const other = provider === 'claude' ? 'codex' : 'claude'
    expect(
      (await f.read(provider, DEFAULT_PROFILE_ID, 'Endpoint A')).models.map((row) => row.id),
    ).toEqual(['a-1'])
    expect(services[provider].version.mock.calls).toEqual([[f.a]])
    expect(services[other].version).not.toHaveBeenCalled()
    expect(f.prepare.mock.calls.map((call) => call[2]?.id)).toEqual([f.a.id])
  })

  it(`${provider}: raw providerModels uses the same canonical endpoint alias`, async () => {
    const f = fixture(provider)
    const read: (profile: string, p: Provider, id?: string) => Promise<ModelCatalogue> =
      f.host.providerModels.bind(f.host)
    await expect(read(DEFAULT_PROFILE_ID, provider, 'Endpoint A')).resolves.toMatchObject({
      ok: true,
      models: [{ id: 'a-1' }],
    })
    expect(f.readVersions).toHaveBeenCalledExactlyOnceWith(f.a)
    expect(f.prepare).toHaveBeenCalledExactlyOnceWith(provider, DEFAULT_PROFILE_ID, f.a)
  })

  it(`${provider}: each built-in connection is listed on its own with no version read`, async () => {
    const f = fixture(provider)
    for (const id of [undefined, `${provider}:sign-in`, `${provider}:api-key`]) {
      expect((await f.read(provider, DEFAULT_PROFILE_ID, id)).models.map((row) => row.id)).toEqual([
        'local-model',
      ])
    }
    expect(f.readVersions).not.toHaveBeenCalled()
    // The unnamed ask is on the default, the sign-in here, so the two share one read.
    expect(f.prepare.mock.calls.map((call) => call[2]?.id)).toEqual([
      `${provider}:sign-in`,
      `${provider}:api-key`,
    ])
    await f.host.providerVersions()
    expect(f.readVersions.mock.calls).toEqual([[]])
  })

  it(`${provider}: an unknown route is refused before version or model launch admission`, async () => {
    const f = fixture(provider)
    await expect(f.read(provider, DEFAULT_PROFILE_ID, 'not-a-connection')).rejects.toBeInstanceOf(
      ProviderConnectionUnavailable,
    )
    expect(f.readVersions).not.toHaveBeenCalled()
    expect(f.prepare).not.toHaveBeenCalled()
  })

  it(`${provider}: an absent profile starts neither endpoint version work nor a model child`, async () => {
    const f = fixture(provider)
    const answer = await f.read(provider, 'no-such-profile', f.a.id)
    expect(answer.notAsked).toEqual({ ok: false, reason: 'no-profile' })
    expect(f.readVersions).not.toHaveBeenCalled()
    expect(f.prepare).not.toHaveBeenCalled()
  })

  it(`${provider}: the home adapter prepares the profile's one home without a module preparer`, async () => {
    const f = fixture(provider, false)
    await f.read(provider, DEFAULT_PROFILE_ID, f.a.id)
    expect(f.prepareHome).toHaveBeenCalledExactlyOnceWith(provider, DEFAULT_PROFILE_ID)
    expect(f.prepare).not.toHaveBeenCalled()
  })

  it(`${provider}: shutdown during the owned version read starts no model preparation`, async () => {
    const f = fixture(provider)
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    f.readVersions.mockImplementationOnce(async () => {
      await held
      return providerRecord(() => version('1'))
    })
    const pending = f.read(provider, DEFAULT_PROFILE_ID, f.a.id)
    try {
      await Promise.resolve()
      await Promise.resolve()
      expect(f.readVersions).toHaveBeenCalledExactlyOnceWith(f.a)
      expect(f.prepare).not.toHaveBeenCalled()
    } finally {
      const closing = f.host.closeAll()
      release()
      await Promise.all([pending, closing])
    }
    expect((await pending).notAsked).toEqual({ ok: false, reason: 'closing' })
    expect(f.prepare).not.toHaveBeenCalled()
  })

  it(`${provider}: selected launch choices use one canonical ID for the list and auth`, async () => {
    const f = fixture(provider)
    const auth = vi
      .spyOn(f.host, 'checkProviderAuth')
      .mockResolvedValue({ state: 'unknown', reason: 'Fictional check' })
    const answer = await f.choices(provider, DEFAULT_PROFILE_ID, 'Endpoint A')
    expect(answer.list.models.map((row) => row.id)).toEqual(['a-1'])
    expect(answer.defaultConnectionId).toBe(f.a.id)
    expect(auth.mock.calls[0]).toEqual([provider, DEFAULT_PROFILE_ID, false, f.a.id])
  })

  it(`${provider}: selected choices perform a passive check with the actual qualified auth row`, async () => {
    const check = vi.fn<ProviderAuthOps['check']>(async () => ({
      state: 'absent',
      reason: 'Fictional passive answer',
    }))
    const probe = vi.fn<NonNullable<ProviderAuthOps['probe']>>(async () => ({
      state: 'unknown',
      reason: 'Fictional manual answer',
    }))
    const noGesture = vi.fn((): never => {
      throw new Error('No credential gesture')
    })
    const auth: ProviderAuthOps = {
      check,
      probe,
      credentialHome: () => '/fictional/auth-home',
      reprovision: noGesture,
      signIn: noGesture,
    }
    const f = fixture(provider, true, auth)
    const answer = await f.choices(provider, DEFAULT_PROFILE_ID, 'Endpoint A')
    expect(answer.ready).toBe(false)
    expect(answer.reason).toBe('Fictional passive answer')
    expect(check.mock.calls[0]).toEqual([
      provider,
      DEFAULT_PROFILE_ID,
      expect.any(AbortSignal),
      f.a,
    ])
    expect(probe).not.toHaveBeenCalled()
    expect(noGesture).not.toHaveBeenCalled()
  })

  it(`${provider}: an unknown launch-choice route reaches neither models nor auth`, async () => {
    const f = fixture(provider)
    const auth = vi
      .spyOn(f.host, 'checkProviderAuth')
      .mockResolvedValue({ state: 'unknown', reason: 'Fictional check' })
    await expect(f.choices(provider, DEFAULT_PROFILE_ID, 'missing-route')).rejects.toBeInstanceOf(
      ProviderConnectionUnavailable,
    )
    expect(auth).not.toHaveBeenCalled()
    expect(f.prepare).not.toHaveBeenCalled()
    expect(f.readVersions).not.toHaveBeenCalled()
  })

  it(`${provider}: omitted connection reads the provider’s default route`, async () => {
    const f = fixture(provider)
    const auth = vi
      .spyOn(f.host, 'checkProviderAuth')
      .mockResolvedValue({ state: 'unknown', reason: 'Fictional check' })
    const answer = await f.host.providerLaunchChoices(provider, DEFAULT_PROFILE_ID)
    expect(answer.list.models.map((row) => row.id)).toEqual(['local-model'])
    expect(answer.defaultConnectionId).toBe(f.legacy.id)
    expect(auth.mock.calls[0]).toEqual([provider, DEFAULT_PROFILE_ID, false, f.legacy.id])
    expect(f.readVersions).not.toHaveBeenCalled()
  })

  for (const kind of ['modelList', 'providerLaunchChoices'] as const) {
    it(`${provider}: ${kind} keeps the selected endpoint through the real command decoder`, async () => {
      const f = fixture(provider)
      vi.spyOn(f.host, 'checkProviderAuth').mockResolvedValue({
        state: 'unknown',
        reason: 'Fictional check',
      })
      const input = { kind, provider, profileId: DEFAULT_PROFILE_ID, connectionId: 'Endpoint A' }
      expect(runtimeCommandSchema.parse(input)).toEqual(input)
      const answer = await executeRuntimeCommand(
        f.host,
        new RecordingSink('fictional-model-reader'),
        input,
      )
      expect(answer).toMatchObject(
        kind === 'modelList'
          ? { models: [{ id: 'a-1' }] }
          : { list: { models: [{ id: 'a-1' }] }, defaultConnectionId: f.a.id },
      )
    })

    it(`${provider}: ${kind} keeps omission exact and rejects malformed selected IDs`, () => {
      const legacy = { kind, provider }
      expect(runtimeCommandSchema.parse(legacy)).toEqual(legacy)
      for (const connectionId of ['', null, 17]) {
        expect(runtimeCommandSchema.safeParse({ ...legacy, connectionId }).success).toBe(false)
      }
      for (const gesture of ['signInProvider', 'reprovisionProviderAuth']) {
        const command = { kind: gesture, provider }
        expect(runtimeCommandSchema.parse(command)).toEqual(command)
        const selected = { ...command, connectionId: 'fictional-auth-choice' }
        expect(runtimeCommandSchema.parse(selected)).toEqual(selected)
        for (const connectionId of ['', null, 17]) {
          expect(runtimeCommandSchema.safeParse({ ...command, connectionId }).success).toBe(false)
        }
      }
    })
  }

  it(`${provider}: only its bound version service receives selected endpoint metadata`, async () => {
    const { unread, row, services, bound } = boundVersionServices(provider)
    const read: (
      selected?: ProviderConnection,
    ) => Promise<Readonly<Record<Provider, ProviderVersion>>> = providerVersionsFromModules(bound)
    const answer = await read(row)
    expect(answer[provider].version).toBe(`${provider}:${row.id}`)
    for (const p of ['claude', 'codex'] as const) {
      expect(services[p].version.mock.calls).toEqual(p === provider ? [[row]] : [[]])
    }
    expect(unread).not.toHaveBeenCalled()
  })

  it(`${provider}: one connection's version is read by its own provider's service alone`, async () => {
    const { unread, row, services, bound } = boundVersionServices(provider)
    const read = providerVersionFromModules(bound)
    expect((await read(row)).version).toBe(`${provider}:${row.id}`)
    for (const p of ['claude', 'codex'] as const) {
      expect(services[p].version.mock.calls).toEqual(p === provider ? [[row]] : [])
    }
    expect(unread).not.toHaveBeenCalled()
  })
}
