import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ProviderConnection } from '@brobot2/shared'
import { API_KEYS_FILE, ApiKeys } from '../src/main/connections/secrets'
import { deriveProviderHome, homePathsForProvider } from '../src/main/connections/homes'
import { createProviderModules, desktopProviderInputs } from '../src/main/providers'
import type { DesktopProviderContext } from '../src/main/providers/desktop-context'

/** Every key here is a made-up string. */
const FOUR = 'fictional-fourth-connection'

let userData: string
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'fictional-own-keys-'))
})
afterEach(() => rmSync(userData, { recursive: true, force: true }))

const fileOf = (): string => join(userData, API_KEYS_FILE)
const onDisk = (): { keys: Record<string, unknown> } => JSON.parse(readFileSync(fileOf(), 'utf8'))

describe('each connection keeps its own key', () => {
  it('a change to one connection’s key never touches another’s', async () => {
    const keys = await ApiKeys.open(userData, () => 1000)
    await keys.set('codex', 'fictional-key-one')
    await keys.set('codex', 'fictional-key-four', FOUR)
    await keys.set('codex', 'fictional-key-one-again')

    expect(await keys.read('codex')).toBe('fictional-key-one-again')
    expect(await keys.read('codex', FOUR)).toBe('fictional-key-four')
    expect(keys.revision('codex', FOUR)).toBe(1)
    expect(keys.revision('codex')).toBe(2)

    await keys.remove('codex')
    expect(keys.status('codex').set).toBe(false)
    expect(keys.status('codex', FOUR).set).toBe(true)
    expect(Object.keys(onDisk().keys)).toEqual([FOUR])
  })

  it('the built-in key connection’s key stays under its provider’s name', async () => {
    const saved = {
      version: 1,
      keys: {
        claude: { key: 'fictional-claude-key', setAt: 11 },
        codex: { key: 'fictional-codex-key', setAt: 12 },
      },
    }
    writeFileSync(fileOf(), JSON.stringify(saved))
    const keys = await ApiKeys.open(userData, () => 1000)

    expect(await keys.current('claude', 'claude:api-key')).toEqual(saved.keys.claude)
    expect(await keys.current('codex', 'codex:api-key')).toEqual(saved.keys.codex)
    // Reading alone rewrites nothing.
    expect(readFileSync(fileOf(), 'utf8')).toBe(JSON.stringify(saved))

    await keys.set('codex', 'fictional-key-four', FOUR)
    // An older build reads providers’ names only, and keeps what it finds under them.
    expect(onDisk().keys).toEqual({
      ...saved.keys,
      [FOUR]: { key: 'fictional-key-four', setAt: 1000 },
    })

    await keys.set('codex', 'fictional-codex-key-again', 'codex:api-key')
    expect(onDisk().keys).toEqual({
      claude: saved.keys.claude,
      codex: { key: 'fictional-codex-key-again', setAt: 1000 },
      [FOUR]: { key: 'fictional-key-four', setAt: 1000 },
    })
    const again = await ApiKeys.open(userData)
    expect(await again.read('codex')).toBe('fictional-codex-key-again')
    expect(await again.read('codex', FOUR)).toBe('fictional-key-four')
  })

  it('a key file that cannot be read leaves every key connection to be saved again', async () => {
    writeFileSync(fileOf(), 'not a key file')
    const keys = await ApiKeys.open(
      userData,
      () => 1000,
      undefined,
      () => ['claude:api-key', 'codex:api-key', FOUR],
    )
    expect(keys.status('codex', FOUR).readState).toBe('unreadable')

    await keys.set('codex', 'fictional-key-one')
    expect(keys.status('codex').inUse).toBe(true)
    expect(keys.status('codex', FOUR).readState).toBe('unreadable')
    expect(keys.status('claude').readState).toBe('unreadable')
  })
})

describe('a launch takes only its own connection’s key', () => {
  const context = (keys: ApiKeys): DesktopProviderContext => ({
    isPackaged: false,
    resourcesPath: userData,
    platform: 'linux',
    arch: 'arm64',
    managedRoot: join(userData, 'provider-homes'),
    readableFolders: [],
    signal: new AbortController().signal,
    commandLine: { hasSwitch: () => false, getSwitchValue: () => '' },
    keys,
  })
  const added = (provider: 'claude' | 'codex'): ProviderConnection => ({
    id: FOUR,
    provider,
    name: 'Fictional fourth',
    authMethod: 'api-key',
    credentialSource: 'provider-api-key',
    baseUrl: null,
    enabled: true,
    contractVersion: 1,
  })
  const bound = (keys: ApiKeys) =>
    createProviderModules(
      (provider) => homePathsForProvider(userData, provider),
      desktopProviderInputs(context(keys), {
        claude: {
          findProgram: () => ({ path: '/fictional/claude' }) as never,
          readLogin: (() => async () => null) as never,
          renewal: () => async () => 'renewed' as never,
        },
        codex: { resolveProgram: () => ({ path: '/fictional/codex' }) as never },
      }),
    ).access

  for (const provider of ['claude', 'codex'] as const) {
    it(`${provider}: an added connection runs in the agent’s one folder, as the built-in two do`, async () => {
      const keys = await ApiKeys.open(userData)
      await keys.set(provider, 'fictional-fourth-key', FOUR)
      const folder = deriveProviderHome(userData, { profileId: 'fern', provider })

      const launch = await bound(keys)[provider].prepareLaunch('fern', added(provider))

      expect(launch.home).toBe(folder)
      expect(launch.runtime.provider).toBe(provider)
      expect(existsSync(join(folder, 'auth.json'))).toBe(false)
      expect(existsSync(join(userData, 'provider-homes', 'default', 'fern', 'connections'))).toBe(
        false,
      )
    })

    it(`${provider}: a connection with no key does not run on the built-in one`, async () => {
      const keys = await ApiKeys.open(userData)
      await keys.set(provider, 'fictional-built-in-key')
      const module = bound(keys)[provider]

      await expect(module.prepareLaunch('fern', added(provider))).rejects.toThrow(
        'The selected API key is unavailable',
      )
      // A refused key makes no folder.
      expect(existsSync(deriveProviderHome(userData, { profileId: 'fern', provider }))).toBe(false)
      await keys.set(provider, 'fictional-fourth-key', FOUR)
      await keys.remove(provider)
      await expect(module.prepareLaunch('fern', added(provider))).resolves.toBeDefined()
    })
  }

  it('codex: a key connection’s launch and removal leave the subscription’s sign-in file untouched', async () => {
    const keys = await ApiKeys.open(userData)
    await keys.set('codex', 'fictional-fourth-key', FOUR)
    const home = deriveProviderHome(userData, { profileId: 'fern', provider: 'codex' })
    const signIn = join(home, 'auth.json')
    mkdirSync(home, { recursive: true })
    writeFileSync(
      signIn,
      JSON.stringify({ auth_mode: 'chatgpt', tokens: { account_id: 'fictional-account' } }),
    )
    const before = { bytes: readFileSync(signIn, 'utf8'), at: statSync(signIn).mtimeMs }

    await bound(keys).codex.prepareLaunch('fern', added('codex'))
    await keys.remove('codex', FOUR)

    expect(readFileSync(signIn, 'utf8')).toBe(before.bytes)
    expect(statSync(signIn).mtimeMs).toBe(before.at)
  })
})
