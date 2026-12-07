import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentRuntime } from '@brobot2/runtime'
import type { PreparedConnection } from '@brobot2/runtime/provider-module'
import type { Provider } from '@brobot2/shared'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { createConnections } from '../src/main/connections/index'
import { homePathsForProvider } from '../src/main/connections/homes'
import { registeredKinds, type RegisteredKind } from '../src/main/connections/kinds'
import { ApiKeys } from '../src/main/connections/secrets'
import {
  createProviderDoor,
  createProviderModules,
  desktopProviderInputs,
  providerFolders,
} from '../src/main/providers/index'

/** The door over a real workspace database and key file, with stand-in kinds and providers. */
const keyKind = (provider: Provider): RegisteredKind => ({
  kind: {
    id: `${provider}-api-key`,
    provider,
    label: 'API key',
    fields: [{ name: 'key', label: 'API key', secret: true }],
    prepare: async (owned) => ({ key: await owned.secret() }),
    check: async () => ({ state: 'unknown', reason: 'Fictional' }),
  },
})

const worlds: AServiceWorld[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.cleanUp()
})

async function aDoor() {
  const world = aServiceWorld()
  worlds.push(world)
  const apiKeys = await ApiKeys.open(world.folder)
  const folderOf = (provider: Provider, profile: string) => join(world.folder, profile, provider)
  const connections = createConnections({
    db: world.db,
    apiKeys,
    kinds: [keyKind('claude'), keyKind('codex')],
    folderOf,
    makeFolder: async (provider, profile) => folderOf(provider, profile),
    defaultProfile: 'brobot',
  })
  const started: [Provider, PreparedConnection][] = []
  const runtimeFor = (provider: Provider) => (prepared: PreparedConnection) => {
    started.push([provider, prepared])
    return { provider } as AgentRuntime
  }
  const door = createProviderDoor(
    { claude: { runtimeFor: runtimeFor('claude') }, codex: { runtimeFor: runtimeFor('codex') } },
    connections,
  )
  return { door, apiKeys, started, folderOf }
}

/** The app's own inputs to the providers, over a made-up workspace. */
const appInputs = (world: AServiceWorld, apiKeys: ApiKeys) => ({
  isPackaged: false,
  resourcesPath: world.folder,
  platform: 'linux' as const,
  arch: 'arm64',
  managedRoot: join(world.folder, 'provider-homes'),
  readableFolders: [],
  signal: new AbortController().signal,
  commandLine: { hasSwitch: () => false, getSwitchValue: () => '' },
  keys: apiKeys,
})

describe('the provider door', () => {
  it('starts a connection’s own provider on its folder, key and revision', async () => {
    const f = await aDoor()
    const added = await f.door.connections.add({
      provider: 'codex',
      kind: 'codex-api-key',
      name: 'Fictional harbour',
      fields: { key: 'sk-test-harbour' }, // gitleaks:allow — a made-up key
    })

    const launched = await f.door.launch(added.id, 'fern')

    const folder = f.folderOf('codex', 'fern')
    expect(f.started).toEqual([
      [
        'codex',
        {
          connectionId: added.id,
          revision: launched.revision,
          folder,
          start: { key: 'sk-test-harbour' },
        },
      ],
    ])
    expect(launched).toMatchObject({ folder, runtime: { provider: 'codex' } })
    expect(f.door.folder(added.id, 'fern')).toBe(folder)
  })

  it('keeps a connection’s revision when another connection’s key changes', async () => {
    const f = await aDoor()
    await f.apiKeys.set('claude', 'sk-test-first') // gitleaks:allow — a made-up key
    const before = await f.door.launch('claude:api-key', 'fern')

    await f.apiKeys.set('codex', 'sk-test-other') // gitleaks:allow — a made-up key
    expect((await f.door.launch('claude:api-key', 'fern')).revision).toBe(before.revision)

    await f.apiKeys.set('claude', 'sk-test-second') // gitleaks:allow — a made-up key
    expect((await f.door.launch('claude:api-key', 'fern')).revision).toBeGreaterThan(
      before.revision,
    )
  })

  it('starts nothing for a connection that is not saved', async () => {
    const f = await aDoor()
    await expect(f.door.launch('claude:not-saved', 'fern')).rejects.toThrow()
    expect(f.started).toEqual([])
  })

  it('gives callers the connection operations without prepare or folder', async () => {
    const f = await aDoor()
    expect(Object.keys(f.door.connections).sort()).toEqual(
      ['add', 'check', 'kinds', 'list', 'remove', 'signIn', 'update'].sort(),
    )
  })

  it('starts both providers’ own programs through the modules the app binds', async () => {
    const world = aServiceWorld()
    worlds.push(world)
    const apiKeys = await ApiKeys.open(world.folder)
    const pathsFor = (provider: Provider) => homePathsForProvider(world.folder, provider)
    const modules = createProviderModules(
      pathsFor,
      desktopProviderInputs(appInputs(world, apiKeys), {
        claude: { findProgram: () => ({ path: '/fictional/claude' }) as never },
        codex: { resolveProgram: () => ({ path: '/fictional/codex' }) as never },
      }),
    ).modules
    const connections = createConnections({
      db: world.db,
      apiKeys,
      kinds: registeredKinds({ claude: {}, codex: { paths: pathsFor('codex') } }),
      folderOf: (provider, profile) => pathsFor(provider).homeOf(profile),
      makeFolder: async (provider, profile) => pathsFor(provider).homeOf(profile),
      defaultProfile: 'brobot',
    })
    const door = createProviderDoor(modules, connections)

    for (const provider of ['claude', 'codex'] as const) {
      await apiKeys.set(provider, `sk-test-${provider}`) // gitleaks:allow — a made-up key
      const launched = await door.launch(`${provider}:api-key`, 'fern')
      expect(launched.runtime.provider).toBe(provider)
    }
  })

  it('gives an added key connection its folder with no login and no other key', async () => {
    const world = aServiceWorld()
    worlds.push(world)
    const apiKeys = await ApiKeys.open(world.folder)
    const pathsFor = (provider: Provider) => homePathsForProvider(world.folder, provider)
    const inputs = desktopProviderInputs(appInputs(world, apiKeys))
    const folders = providerFolders(pathsFor, inputs)
    const connections = createConnections({
      db: world.db,
      apiKeys,
      kinds: registeredKinds({ claude: {}, codex: { paths: pathsFor('codex') } }),
      folderOf: (provider, profile) => pathsFor(provider).homeOf(profile),
      makeFolder: (provider, profile) => folders[provider](profile),
      defaultProfile: 'brobot',
    })

    for (const provider of ['claude', 'codex'] as const) {
      const added = await connections.add({
        provider,
        kind: `${provider}-api-key`,
        name: 'Fictional harbour',
        fields: { key: `sk-test-${provider}` }, // gitleaks:allow — a made-up key
      })
      const prepared = await connections.prepare(added.id, 'fern')
      expect(existsSync(prepared.folder)).toBe(true)
      expect(existsSync(join(prepared.folder, 'auth.json'))).toBe(false)
    }
  })
})
