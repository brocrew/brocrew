import { idleOpencode } from './helpers/idle-opencode'
import { afterEach, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { providerRecord, type Provider, type ProviderConnection } from '@brobot2/shared'
import * as codexRuntimeModule from '@brobot2/runtime/codex'
import { createProviderModules, providerAuthFromModules } from '../src/main/providers'
import { providerHomesRoot, DEFAULT_PROFILE_ID } from '../src/main/profiles'
import { deriveProviderHome, homePathsForProvider } from '../src/main/connections/homes'

const roots: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function nativeHomes(useCopyPrimitive = false) {
  const root = mkdtempSync(join(tmpdir(), 'fictional-native-connections-'))
  roots.push(root)
  const provision = vi.fn((_managed: string, home: string) => {
    mkdirSync(home, { recursive: true })
  })
  const copied = vi.fn()
  const paths = providerRecord((provider) => homePathsForProvider(root, provider))
  const modules = createProviderModules((provider) => paths[provider], {
    claude: {
      runtime: { program: () => '/fictional/claude', key: () => 'fictional-key' },
      home: {
        provisionHome: provision,
        key: () => 'fictional-key',
        login: async () => 'fictional-login',
        health: async () => ({ ok: true }),
      },
      auth: {},
    },
    codex: {
      runtime: { command: () => '/fictional/codex' },
      home: {
        provisionHome: provision,
        provisionCodexAuth: useCopyPrimitive ? undefined : copied,
        key: {
          current: () => ({ key: 'fictional-key', setAt: 1 }),
          change: async () => ({ ok: true, authMethod: null }),
        },
      },
      auth: { command: () => '/fictional/codex' },
    },
    opencode: idleOpencode,
  }).access
  return { root, modules, provision, copied, paths }
}

function connection(
  provider: Provider,
  id: string,
  method: 'api-key' | 'sign-in',
): ProviderConnection {
  return {
    id,
    provider,
    name: 'Fictional selected route',
    authMethod: method,
    credentialSource: method === 'api-key' ? 'provider-api-key' : 'provider-sign-in',
    enabled: true,
  }
}

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: the credential reservation names the one home without provisioning`, () => {
    const { root, modules, provision, copied } = nativeHomes()
    expect(providerAuthFromModules(modules).credentialHome(provider, 'fern')).toBe(
      deriveProviderHome(root, {
        profileId: provider === 'codex' ? DEFAULT_PROFILE_ID : 'fern',
        provider,
      }),
    )
    expect(provision).not.toHaveBeenCalled()
    expect(copied).not.toHaveBeenCalled()
  })

  for (const method of ['api-key', 'sign-in'] as const) {
    it(`${provider}: real ${method} preparation of each added route returns the profile's one home`, async () => {
      const { root, modules, copied } = nativeHomes()
      const selected = ['fictional-server-a', 'fictional-server-b'].map((id) =>
        connection(provider, id, method),
      )
      for (const route of selected) {
        const prepared = await modules[provider].prepareLaunch('fern', route)
        expect(prepared.home).toBe(deriveProviderHome(root, { profileId: 'fern', provider }))
        expect(prepared.runtime.provider).toBe(provider)
      }
      if (provider === 'codex' && method === 'api-key') expect(copied).not.toHaveBeenCalled()
    })
  }
}

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: omitted reservation and preparation keep their old forwarding arity`, async () => {
    const { root, modules, paths, provision } = nativeHomes()
    const reserved = vi.spyOn(modules[provider].auth, 'credentialHome')
    const home = vi.spyOn(paths[provider], 'homeOf')
    const legacy = deriveProviderHome(root, { profileId: 'fern', provider })
    expect(providerAuthFromModules(modules).credentialHome(provider, 'fern')).toBe(
      provider === 'codex'
        ? deriveProviderHome(root, { profileId: DEFAULT_PROFILE_ID, provider })
        : legacy,
    )
    expect(reserved).toHaveBeenCalledExactlyOnceWith('fern')
    expect(home.mock.calls).toEqual(
      provider === 'codex' ? [['fern'], [DEFAULT_PROFILE_ID]] : [['fern']],
    )
    expect(provision).not.toHaveBeenCalled()
    home.mockClear()
    const signIn = connection(provider, `${provider}:sign-in`, 'sign-in')
    expect((await modules[provider].prepareLaunch('fern', signIn)).home).toBe(legacy)
    expect(home).toHaveBeenCalledExactlyOnceWith('fern')
  })
}

it('a selected Codex check probes the workspace’s Settings home', async () => {
  const { root, modules } = nativeHomes()
  const probe = vi.spyOn(codexRuntimeModule, 'probeCodexAuthInHome').mockResolvedValue({
    state: 'unknown',
    reason: 'Fictional probe result',
  })
  const selected = connection('codex', 'fictional-server-a', 'sign-in')
  const home = deriveProviderHome(root, { profileId: DEFAULT_PROFILE_ID, provider: 'codex' })
  mkdirSync(deriveProviderHome(root, { profileId: 'fern', provider: 'codex' }), { recursive: true })
  await expect(
    providerAuthFromModules(modules).check('codex', 'fern', undefined, selected),
  ).resolves.toEqual({ state: 'unknown', reason: 'Fictional probe result' })
  expect(probe).toHaveBeenCalledExactlyOnceWith(expect.any(Function), home, home, undefined)
})

it('Codex preparation of a selected sign-in shares the workspace’s one sign-in', async () => {
  const { root, modules } = nativeHomes(true)
  const copy = vi.spyOn(codexRuntimeModule, 'shareCodexSignIn').mockResolvedValue('joined')
  await modules.codex.prepareLaunch('fern', connection('codex', 'fictional-server-a', 'sign-in'))
  expect(copy).toHaveBeenCalledExactlyOnceWith(
    deriveProviderHome(root, { profileId: 'fern', provider: 'codex' }),
    {
      managedRoot: providerHomesRoot(root),
      ownHome: deriveProviderHome(root, { profileId: DEFAULT_PROFILE_ID, provider: 'codex' }),
      replacesAKeyLogin: true,
      completedSignInHome: undefined,
    },
  )
})
