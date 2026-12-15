import { afterEach, expect, it, vi } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type RuntimeEvent } from '@brobot2/runtime'
import { FakeRuntime } from '@brobot2/runtime/testing'
import {
  CodexRefusedItsSignInError,
  codexCopyIdentityIn,
  codexSignInTagIn,
} from '@brobot2/runtime/codex'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ProviderAuthOps } from '../src/main/connections/homes'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { deriveProviderHome } from '../src/main/connections/homes'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { fixtureProviderConfig, neutralHostDeps } from './lib/host-fixture'
import { withADoor } from './helpers/a-door'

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
    enabled: true,
  }
}

function keyPresence(state?: 'saved' | 'throws') {
  return vi.fn(() => {
    if (state === 'throws') throw new Error('Fictional key status unreadable')
    return state === 'saved'
  })
}

function fixture(provider: Provider, keyState?: 'saved' | 'throws') {
  world = aServiceWorld()
  world.anAgent('fern', 'normal', provider)
  const a = signInConnection(provider, 'endpoint-a', 'Endpoint A')
  const keyPresent = keyPresence(keyState)
  const b = signInConnection(provider, 'endpoint-b', 'Endpoint B')
  const builtin = signInConnection(provider, `${provider}:sign-in`, 'Sign-in')
  for (const row of [a, b])
    world.db
      .prepare(
        'INSERT INTO provider_connection(id, provider, name, auth_method, credential_source) VALUES(?,?,?,?,?)',
      )
      .run(row.id, row.provider, row.name, row.authMethod, row.credentialSource)
  const home = (p: Provider, profileId: string) =>
    deriveProviderHome(world.folder, { provider: p, profileId })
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
    const path = home(p, profileId)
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
  host = new RuntimeHost(
    withADoor({
      ...neutralHostDeps(() => world.folder),
      store: world.store,
      createRuntime: () => runtime,
      prepareProviderHome: async (p, profileId) => (await prepare(p, profileId)).home,
      providerHomePath: (p, profileId) => home(p, profileId),
      prepareProviderLaunch: prepare,
      connectionFor: resolve,
      providerAuth: ops,
      ...(keyState === undefined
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
    }),
  )
  const running = async (connectionId: string) => {
    const created = await host.createSession(
      {
        provider,
        profileId: 'fern',
        cwd: world.folder,
        connectionId,
        model: `fake-${provider}-a`,
        reasoningEffort: 'medium',
      },
      world.window,
    )
    const result = start.mock.results.at(-1)
    if (result?.type !== 'return') throw new Error('No fake start')
    const handle = await result.value
    const checkSignIn = vi.fn(async () => false)
    const tag = codexSignInTagIn(home(provider, 'fern'))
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
  it(`a refused ${id} keeps its selected route after a model pick on B`, async () => {
    const f = fixture('codex')
    const { created, refuse, handle } = await f.running(id)
    const pickOnB = { model: 'fake-codex-b', effort: null }
    world.store.aPersonPicked(f.b.id, pickOnB, Date.now())
    await refuse()
    expect(f.credentialHome).not.toHaveBeenCalled()
    expect(world.store.connectionOf(created.sessionId)).toBe(f.a.id)
    expect(world.store.lastPicked('codex', f.b.id)).toEqual(pickOnB)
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
    expect(f.credentialHome).toHaveBeenCalledExactlyOnceWith('codex', 'fern')
    // B signs in with the same file in the same folder, so the refusal is its refusal too.
    expect(await host.checkProviderAuth('codex', 'fern', false, f.b.id)).toMatchObject({
      state: 'stale',
    })
    expect(f.credentialHome.mock.calls.at(-1)).toEqual(['codex', 'fern'])
  })
}

it('a refusal does not read or replace a copied sign-in with a built-in route', async () => {
  const f = fixture('codex')
  const { created, refuse } = await f.running(f.builtin.id)
  await refuse()
  expect(f.credentialHome).not.toHaveBeenCalled()
  expect(world.store.connectionOf(created.sessionId)).toBe(f.builtin.id)
})

for (const keyState of [undefined, 'saved', 'throws'] as const) {
  for (const opening of ['fresh', 'resume', 'turn'] as const) {
    it(`${opening} never replaces a refused Codex sign-in on selected A with ${keyState ?? 'no'} global key status`, async () => {
      const f = fixture('codex', keyState)
      const home = f.home('codex', 'fern')
      mkdirSync(home, { recursive: true })
      writeFileSync(join(home, 'auth.json'), 'Fictional old sign-in')
      const copy = codexCopyIdentityIn(home)
      if (opening === 'fresh') {
        f.start.mockRejectedValueOnce(
          new CodexRefusedItsSignInError('Fictional refused start', copy),
        )
        await expect(
          host.createSession(
            {
              provider: 'codex',
              profileId: 'fern',
              connectionId: f.a.id,
              model: 'fake-codex-a',
              reasoningEffort: 'medium',
              cwd: world.folder,
            },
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
      expect(f.credentialHome).not.toHaveBeenCalled()
      expect(f.keyPresent).not.toHaveBeenCalled()
    })
  }
}
