import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ProviderConnection } from '@brobot2/shared'
import * as codex from '@brobot2/runtime/codex'
import { stopKeepingCodexSignInsInStep } from '../../../packages/runtime/src/codex/shared-sign-in'
import { aCodexWorkspace, aFakeNativeSignIn } from './lib/codex-workspace-fixture'

vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>()
  return { ...actual, readFileSync: vi.fn(actual.readFileSync) }
})

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return { ...actual, rm: vi.fn(actual.rm) }
})
beforeEach(async () => {
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  vi.mocked(rm).mockReset().mockImplementation(actual.rm)
  const files = await vi.importActual<typeof import('node:fs')>('node:fs')
  vi.mocked(readFileSync).mockReset().mockImplementation(files.readFileSync)
})
const roots: string[] = []
afterEach(() => {
  stopKeepingCodexSignInsInStep()
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const selected: ProviderConnection = {
  id: 'codex:cedar',
  provider: 'codex',
  name: 'Cedar',
  authMethod: 'sign-in',
  credentialSource: 'provider-sign-in',
  baseUrl: null,
  enabled: true,
  contractVersion: 1,
}
const account = (id: string) => JSON.stringify({ auth_mode: 'chatgpt', tokens: { account_id: id } })
function fixture(noLinks = false) {
  const root = mkdtempSync(join(tmpdir(), 'brocrew-selected-sign-in-'))
  roots.push(root)
  const homeOf = (profile: string) => join(root, profile, 'codex')
  const a = account('fictional-account-a')
  const b = account('fictional-account-b')
  for (const profile of ['brobot', 'fern']) {
    mkdirSync(homeOf(profile), { recursive: true })
    writeFileSync(join(homeOf(profile), 'auth.json'), a)
  }
  if (noLinks) {
    const share = codex.shareCodexSignIn
    vi.spyOn(codex, 'shareCodexSignIn').mockImplementation((home, options) =>
      share(home, {
        ...options,
        platform: 'win32',
        link() {
          throw Object.assign(new Error('Fictional link refusal'), { code: 'EPERM' })
        },
      }),
    )
  }
  const change = vi.fn(async () => ({ ok: true as const, authMethod: null }))
  const key = { current: () => null, isSaved: () => false, change }
  const module = aCodexWorkspace(root, homeOf, ['brobot', 'fern'], key)
  return { module, homeOf, a, b, change }
}

it('an explicit sign-in replaces an unstamped disk key with the workspace’s account', async () => {
  const f = fixture()
  await f.module.home.prepare('brobot')
  const home = f.homeOf('fern')
  writeFileSync(
    join(home, 'auth.json'),
    JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: 'fictional-unstamped-key' }),
  )
  const launch = await f.module.prepareLaunch('fern', { ...selected, id: 'codex:sign-in' })
  expect(readFileSync(join(launch.home, 'auth.json'), 'utf8')).toBe(f.a)
  expect(f.change).not.toHaveBeenCalled()
})

it('with no sign-in in the workspace, a sign-in connection cannot run a disk key', async () => {
  const f = fixture()
  rmSync(join(f.homeOf('brobot'), 'auth.json'))
  const home = f.homeOf('fern')
  const login = JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: 'fictional-unstamped-key' })
  writeFileSync(join(home, 'auth.json'), login)
  await expect(
    f.module.prepareLaunch('fern', { ...selected, id: 'codex:sign-in' }),
  ).rejects.toBeInstanceOf(codex.NoCodexSignInOnThisComputerError)
  expect(readFileSync(join(home, 'auth.json'), 'utf8')).toBe(login)
  expect(f.change).not.toHaveBeenCalled()
})

it('a denied Windows link followed by an unreadable publication cannot launch the disk key', async () => {
  const f = fixture(true)
  aFakeNativeSignIn(f.b)
  expect((await (await f.module.auth.signIn('fern', undefined, selected)).completed).success).toBe(
    true,
  )
  const home = f.homeOf('fern')
  const oldKey = JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: 'fictional-unstamped-key' })
  writeFileSync(join(home, 'auth.json'), oldKey)
  let linkRefused = false
  const actual = await vi.importActual<typeof import('node:fs')>('node:fs')
  const failure = Object.assign(new Error('Fictional publication read refused'), { code: 'EACCES' })
  vi.mocked(readFileSync).mockImplementation((...args) => {
    if (linkRefused && String(args[0]).endsWith(join('codex-sign-ins', 'workspace', 'auth.json')))
      throw failure
    return Reflect.apply(actual.readFileSync, undefined, args)
  })
  const shared = await vi.importActual<
    typeof import('../../../packages/runtime/src/codex/shared-sign-in')
  >('../../../packages/runtime/src/codex/shared-sign-in')
  vi.mocked(codex.shareCodexSignIn).mockImplementation((target, options) =>
    shared.shareCodexSignIn(target, {
      ...options,
      platform: 'win32',
      link() {
        linkRefused = true
        throw Object.assign(new Error('Fictional link refusal'), { code: 'EPERM' })
      },
    }),
  )
  await expect(f.module.prepareLaunch('fern', selected)).rejects.toBe(failure)
  expect(readFileSync(join(home, 'auth.json'), 'utf8')).toBe(oldKey)
  expect(f.change).not.toHaveBeenCalled()
})
