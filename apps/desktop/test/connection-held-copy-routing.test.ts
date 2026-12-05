import { afterEach, expect, it, vi } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type RuntimeEvent } from '@brobot2/runtime'
import { FakeRuntime } from '@brobot2/runtime/testing'
import {
  CodexRefusedItsSignInError,
  codexCopyIdentityIn,
  codexSignInTagIn,
} from '@brobot2/runtime/codex'
import { codexAuth } from '../src/main/providers/codex'
import { providerAuthFromHomes } from '../src/main/providers'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ProviderAuthOps } from '../src/main/providers/auth-operations'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { deriveProviderHome } from '../src/main/connections/homes'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { fixtureProviderConfig, neutralHostDeps } from './lib/host-fixture'

let world: AServiceWorld
let host: RuntimeHost
afterEach(async () => {
  await host?.closeAll()
  await world?.cleanUp()
  vi.restoreAllMocks()
})

function signInConnection(provider: Provider, id: string, name: string): ProviderConnection {
  return {
    id,
    provider,
    name,
    authMethod: 'sign-in',
    credentialSource: 'provider-sign-in',
    baseUrl: null,
    enabled: true,
    contractVersion: 1,
  }
}

type CopyReplacement = (
  provider: Provider,
  profileId: string,
  refused: unknown,
  stillWanted: () => boolean,
  connection?: ProviderConnection,
) => ReturnType<ProviderAuthOps['replaceARefusedCopy']>

function keyPresence(state?: 'saved' | 'throws' | 'unset') {
  return vi.fn(() => {
    if (state === 'throws') throw new Error('Fictional key status unreadable')
    return state === 'saved'
  })
}

function fixture(
  provider: Provider,
  resolver = true,
  auth = true,
  replace?: CopyReplacement,
  options: { keyState?: 'saved' | 'throws' | 'unset'; apiKey?: boolean } = {},
) {
  world = aServiceWorld()
  world.anAgent('fern', 'normal', provider)
  const a: ProviderConnection = {
    ...signInConnection(provider, 'endpoint-a', 'Endpoint A'),
    ...(options.apiKey ? { authMethod: 'api-key', credentialSource: 'provider-api-key' } : {}),
  }
  const keyPresent = keyPresence(options.keyState)
  const b = signInConnection(provider, 'endpoint-b', 'Endpoint B')
  const builtin = signInConnection(provider, `${provider}:sign-in`, 'Sign-in')
  for (const row of [a, b])
    world.db
      .prepare(
        'INSERT INTO provider_connection(id, provider, name, auth_method, credential_source) VALUES(?,?,?,?,?)',
      )
      .run(row.id, row.provider, row.name, row.authMethod, row.credentialSource)
  const home = (p: Provider, profileId: string, row?: ProviderConnection) =>
    deriveProviderHome(world.folder, { provider: p, profileId, connectionId: row?.id })
  const credentialHome = vi.fn<ProviderAuthOps['credentialHome']>(home)
  const noGesture = vi.fn((): never => {
    throw new Error('No credential gesture')
  })
  const check = vi.fn<ProviderAuthOps['check']>(async () => ({
    state: 'absent',
    reason: 'Fictional absent sign-in',
  }))
  const ops: ProviderAuthOps = {
    check,
    credentialHome,
    reprovision: noGesture,
    signIn: noGesture,
    replaceARefusedCopy: replace ?? noGesture,
  }
  const resolve = vi.fn((p: Provider, id?: string | null): ProviderConnection => {
    if (p !== provider) throw new Error('Unexpected provider')
    if (id == null) return builtin
    const row = [a, b, builtin].find((one) => one.id === id || one.name === id)
    if (row === undefined) throw new Error('Unknown fictional route')
    return row
  })
  const runtime = new FakeRuntime(provider)
  const start = vi.spyOn(runtime, 'start')
  const prepare = vi.fn(async (p: Provider, profileId: string, row?: ProviderConnection) => {
    const path = home(p, profileId, row)
    mkdirSync(path, { recursive: true })
    writeFileSync(
      join(path, 'auth.json'),
      JSON.stringify({
        auth_mode: 'chatgpt',
        tokens: { account_id: `acct-fictional-${row?.id ?? 'legacy'}` },
      }),
    )
    return { home: path, runtime }
  })
  let nextSession = 0
  host = new RuntimeHost({
    ...neutralHostDeps(() => world.folder),
    store: world.store,
    createRuntime: () => runtime,
    prepareProviderHome: async (p, profileId) => (await prepare(p, profileId)).home,
    providerHomePath: (p, profileId) => home(p, profileId),
    prepareProviderLaunch: prepare,
    ...(resolver ? { connectionFor: resolve } : {}),
    ...(auth ? { providerAuth: ops } : {}),
    ...(options.keyState === undefined
      ? {}
      : {
          apiKeys: {
            status: (p: Provider) => {
              const set = keyPresent()
              return { provider: p, set, setAt: set ? 123 : null, inUse: set }
            },
            read: noGesture,
            set: noGesture,
            remove: noGesture,
          },
        }),
    listProfiles: () => ['brobot', 'fern'],
    resolveCwd: () => world.folder,
    readProviderConfig: fixtureProviderConfig,
    newSessionId: () => `fictional-held-copy-${++nextSession}`,
  })
  const running = async (connectionId?: string) => {
    const created = await host.createSession(
      {
        provider,
        profileId: 'fern',
        cwd: world.folder,
        ...(connectionId === undefined ? {} : { connectionId }),
      },
      world.window,
    )
    const result = start.mock.results.at(-1)
    if (result?.type !== 'return') throw new Error('No fake start')
    const handle = await result.value
    const checkSignIn = vi.fn(async () => false)
    const tag = codexSignInTagIn(
      home(
        provider,
        'fern',
        connectionId === undefined ? builtin : resolve(provider, connectionId),
      ),
    )
    Object.assign(handle, { checkSignIn, signInTag: () => tag })
    credentialHome.mockClear()
    prepare.mockClear()
    resolve.mockClear()
    check.mockClear()
    start.mockClear()
    keyPresent.mockClear()
    const refuse = async () => {
      await handle.runTurnRefusedOnItsLogin()
      await vi.waitFor(() => {
        expect(
          world.store
            .events(created.sessionId)
            .some(({ event }) => event.type === 'turn' && event.state === 'failed'),
        ).toBe(true)
        expect(checkSignIn).toHaveBeenCalledOnce()
      })
      expect(prepare).not.toHaveBeenCalled()
      expect(resolve).not.toHaveBeenCalled()
      expect(check).not.toHaveBeenCalled()
      expect(start).not.toHaveBeenCalled()
      expect(noGesture).not.toHaveBeenCalled()
    }
    return { created, refuse, handle }
  }
  return { a, b, builtin, home, credentialHome, running, runtime, start, keyPresent, ops }
}

for (const id of ['Endpoint A', 'endpoint-a']) {
  it(`a refused ${id} keeps its selected route after the agent default moves to B`, async () => {
    const f = fixture('codex')
    const { created, refuse, handle } = await f.running(id)
    world.store.setModelChoice('fern', {
      provider: 'codex',
      model: 'model-b',
      effort: null,
      connectionId: f.b.id,
    })
    await refuse()
    expect(f.credentialHome).not.toHaveBeenCalled()
    expect(world.store.connectionOf(created.sessionId)).toBe(f.a.id)
    expect(world.store.modelChoiceOf('fern')?.connectionId).toBe(f.b.id)
    const events = handle as unknown as { push(event: RuntimeEvent): void }
    events.push({
      type: 'error',
      message: 'Fictional refused sign-in',
      cause: 'auth',
      fatal: false,
    })
    await vi.waitFor(() =>
      expect(
        world.store
          .events(created.sessionId)
          .some(({ event }) => event.type === 'error' && event.cause === 'auth'),
      ).toBe(true),
    )
    f.ops.check = async () => ({ state: 'usable', login: 'account', expiresAt: null })
    expect(await host.checkProviderAuth('codex', 'fern', false, f.a.id)).toMatchObject({
      state: 'stale',
    })
    expect(f.credentialHome).toHaveBeenCalledExactlyOnceWith('codex', 'fern', f.a)
    expect(await host.checkProviderAuth('codex', 'fern', false, f.b.id)).toMatchObject({
      state: 'usable',
    })
    expect(f.credentialHome.mock.calls.at(-1)).toEqual(['codex', 'fern', f.b])
  })
}

for (const resolver of [false, true]) {
  it(`a refusal does not read or replace a copied sign-in with ${resolver ? 'a built-in route' : 'legacy routing'}`, async () => {
    const f = fixture('codex', resolver)
    const { created, refuse } = await f.running(resolver ? f.builtin.id : undefined)
    await refuse()
    expect(f.credentialHome).not.toHaveBeenCalled()
    expect(world.store.connectionOf(created.sessionId)).toBe(resolver ? f.builtin.id : null)
    expect(f.home('codex', 'fern', f.builtin)).toBe(f.home('codex', 'fern'))
  })
}

for (const keyState of [undefined, 'saved', 'throws'] as const) {
  for (const opening of ['fresh', 'resume', 'turn'] as const) {
    it(`${opening} never replaces a refused Codex sign-in on selected A with ${keyState ?? 'no'} global key status`, async () => {
      const replace = vi.fn<CopyReplacement>(async () => 'not-tried')
      const f = fixture('codex', true, true, replace, { keyState })
      const home = f.home('codex', 'fern', f.a)
      mkdirSync(home, { recursive: true })
      writeFileSync(join(home, 'auth.json'), 'Fictional old sign-in')
      const copy = codexCopyIdentityIn(home)
      if (opening === 'fresh') {
        f.start.mockRejectedValueOnce(
          new CodexRefusedItsSignInError('Fictional refused start', copy),
        )
        await expect(
          host.createSession(
            { provider: 'codex', profileId: 'fern', connectionId: f.a.id, cwd: world.folder },
            world.window,
          ),
        ).rejects.toThrow('Fictional refused start')
        expect(f.start).toHaveBeenCalledOnce()
      } else {
        const running = await f.running(f.a.id)
        if (opening === 'resume') {
          await host.close(running.created.sessionId, world.window)
          const resume = vi
            .spyOn(f.runtime, 'resume')
            .mockRejectedValueOnce(new CodexRefusedItsSignInError('Fictional refused resume', copy))
          await expect(host.resumeSession(running.created.sessionId, world.window)).rejects.toThrow(
            'Fictional refused resume',
          )
          expect(resume).toHaveBeenCalledOnce()
        } else {
          Object.assign(running.handle, { signInCopyAtLaunch: () => copy })
          await running.refuse()
        }
        expect(world.store.connectionOf(running.created.sessionId)).toBe(f.a.id)
      }
      expect(replace).not.toHaveBeenCalled()
      expect(f.credentialHome).not.toHaveBeenCalled()
      expect(f.keyPresent).not.toHaveBeenCalled()
    })
  }
}

for (const method of ['sign-in', 'api-key'] as const) {
  it(`the native and bound Codex adapters never replace a refused ${method} with another copy`, async () => {
    const f = fixture('codex')
    const home = f.home('codex', 'fern', f.a)
    mkdirSync(home, { recursive: true })
    writeFileSync(join(home, 'auth.json'), 'Fictional held sign-in')
    const copy = codexCopyIdentityIn(home)
    const noHome = vi.fn((): never => {
      throw new Error('No home operation')
    })
    const native = codexAuth(
      {
        managedRoot: world.folder,
        defaultProfile: 'brobot',
        homeOf: noHome,
        profiles: () => [],
        assertMayOpen: noHome,
      },
      { command: noHome },
    )
    const bound = providerAuthFromHomes({ claude: native, codex: native })
    const selected: ProviderConnection = {
      ...f.a,
      authMethod: method,
      credentialSource: method === 'sign-in' ? 'provider-sign-in' : 'provider-api-key',
    }
    expect(await native.replaceARefusedCopy('fern', copy, () => true, selected)).toBe('not-tried')
    expect(await bound.replaceARefusedCopy('codex', 'fern', copy, () => true, selected)).toBe(
      'not-tried',
    )
    expect(readFileSync(join(home, 'auth.json'), 'utf8')).toBe('Fictional held sign-in')
    expect(noHome).not.toHaveBeenCalled()
  })
}
