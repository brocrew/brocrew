import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProviderConnection } from '@brobot2/shared'
import { bindCodexModule } from '../src/main/providers'

// Made-up sign-in and key in a temporary folder; no Codex program is started.
/** The key each launch's program was started on; `undefined` is a launch on the folder's sign-in. */
const startedOn = vi.hoisted(() => [] as (string | undefined)[])
vi.mock('@brobot2/runtime/codex', async (original) => ({
  ...(await original<typeof import('@brobot2/runtime/codex')>()),
  createSpawnTransportFactory: (command: string) => command,
  CodexRuntime: class {
    constructor(_transport: unknown, _authHealth: unknown, apiKey?: string) {
      startedOn.push(apiKey)
    }
    start(): never {
      throw new Error('fictional: the program is not started')
    }
  },
}))

const SUBSCRIPTION = '{"auth_mode":"chatgpt","fictional":"willow"}'
const KEY = 'fictional-fern-key'

let root: string
let home: string
beforeEach(() => {
  startedOn.length = 0
  root = mkdtempSync(join(tmpdir(), 'brocrew-codex-key-folder-'))
  home = join(root, 'willow', 'codex')
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'auth.json'), SUBSCRIPTION)
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function workspace() {
  let saved: { key: string; setAt: number } | null = { key: KEY, setAt: 17 }
  // A key change in the program would rewrite the folder's sign-in, so this one does too.
  const change = vi.fn(async (folder: string) => {
    writeFileSync(join(folder, 'auth.json'), '{"auth_mode":"apikey"}')
    return { ok: true as const, authMethod: 'apikey' }
  })
  const key = { current: () => saved, change }
  const module = bindCodexModule(
    {
      managedRoot: root,
      defaultProfile: 'willow',
      homeOf: () => home,
      profiles: () => ['willow'],
      assertMayOpen: () => {},
    },
    {
      runtime: { command: () => '/fictional/codex' },
      // The folder's sign-in is already current, so putting it there writes nothing.
      home: { key, provisionHome: () => {}, provisionCodexAuth: () => {} },
      auth: { command: () => '/fictional/codex', key },
    },
  ).access
  return {
    module,
    change,
    removeTheKey: () => {
      saved = null
    },
    replaceTheKey: (next: string) => {
      saved = { key: next, setAt: 23 }
    },
  }
}

const connection = (authMethod: 'sign-in' | 'api-key'): ProviderConnection => ({
  id: `codex:${authMethod}`,
  provider: 'codex',
  name: authMethod,
  authMethod,
  credentialSource: authMethod === 'api-key' ? 'provider-api-key' : 'provider-sign-in',
  enabled: true,
})

const signInFile = () => readFileSync(join(home, 'auth.json'), 'utf8')

/** Prepares a launch and starts it, so the agent host builds its program. */
async function launch(f: ReturnType<typeof workspace>, on: ProviderConnection) {
  const { runtime } = await f.module.prepareLaunch('willow', on)
  await expect(runtime.start({ cwd: home, providerHome: home })).rejects.toThrow(
    'fictional: the program is not started',
  )
}

it('a launch on a saved key, and one after the key is removed, leave the sign-in file as it was', async () => {
  const f = workspace()
  await launch(f, connection('api-key'))
  expect(signInFile()).toBe(SUBSCRIPTION)
  f.removeTheKey()
  await launch(f, connection('sign-in'))
  expect(signInFile()).toBe(SUBSCRIPTION)
  expect(f.change).not.toHaveBeenCalled()
  expect(startedOn).toEqual([KEY, undefined])
})

it('a launch on the key connection starts on the key as it is at that launch', async () => {
  const f = workspace()
  await launch(f, connection('api-key'))
  f.replaceTheKey('fictional-moss-key')
  await launch(f, connection('api-key'))
  expect(startedOn).toEqual([KEY, 'fictional-moss-key'])
})

it('a key conversation and a subscription conversation start side by side without changing it', async () => {
  const f = workspace()
  await Promise.all([launch(f, connection('api-key')), launch(f, connection('sign-in'))])
  expect(signInFile()).toBe(SUBSCRIPTION)
  expect(f.change).not.toHaveBeenCalled()
})
