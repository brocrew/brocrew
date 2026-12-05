import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { additionalConnectionId, type ProviderConnection } from '@brobot2/shared'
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
const stamp = 'brobot-api-key-login.json'
function fixture(noLinks = false) {
  const root = mkdtempSync(join(tmpdir(), 'brocrew-selected-sign-in-'))
  roots.push(root)
  // Hex, as the app names the folder: Windows takes no ':' in a name.
  const homeOf = (profile: string, connectionId?: string) => {
    const own = additionalConnectionId('codex', connectionId)
    const folder = own === undefined ? 'builtin' : Buffer.from(own).toString('hex')
    return join(root, profile, folder, 'codex')
  }
  const a = account('fictional-account-a')
  const b = account('fictional-account-b')
  const c = account('fictional-account-c')
  for (const profile of ['brobot', 'fern']) {
    for (const id of [undefined, selected.id]) {
      mkdirSync(homeOf(profile, id), { recursive: true })
      writeFileSync(join(homeOf(profile, id), 'auth.json'), id === undefined ? a : c)
    }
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
  const unchangedBuiltin = () => {
    for (const profile of ['brobot', 'fern'])
      expect(readFileSync(join(homeOf(profile), 'auth.json'), 'utf8')).toBe(a)
  }
  return { module, root, homeOf, a, b, c, change, unchangedBuiltin }
}

for (const noLinks of [false, true]) {
  it(`a selected connection uses the workspace's temporary sign-in and keeps the built-in account (${noLinks ? 'no links' : 'links'})`, async () => {
    const f = fixture(noLinks)
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    const native = aFakeNativeSignIn(f.b, { finish: pending })
    const started = await f.module.auth.signIn('fern', undefined, selected)
    try {
      expect(native.ranIn()).toMatch(new RegExp('\\.login-'))
      expect(native.ranIn()?.startsWith(f.homeOf('brobot', selected.id))).toBe(true)
      expect(readFileSync(join(f.homeOf('brobot', selected.id), 'auth.json'), 'utf8')).toBe(f.c)
      f.unchangedBuiltin()
    } finally {
      finish()
      await started.completed
    }
    expect((await started.completed).success).toBe(true)
    expect(existsSync(native.ranIn()!)).toBe(false)
    expect(f.module.auth.credentialHome('fern', selected)).toBe(f.homeOf('brobot', selected.id))
    const launch = await f.module.prepareLaunch('fern', selected)
    expect(launch.home).toBe(f.homeOf('fern', selected.id))
    expect(readFileSync(join(launch.home, 'auth.json'), 'utf8')).toBe(f.b)
    f.unchangedBuiltin()
  })
}

it('a selected connection preserves its confirmed account behind an obsolete stamp', async () => {
  const f = fixture(true)
  aFakeNativeSignIn(f.b)
  expect((await (await f.module.auth.signIn('fern', undefined, selected)).completed).success).toBe(
    true,
  )
  for (const profile of ['brobot', 'fern']) {
    writeFileSync(join(f.homeOf(profile, selected.id), 'auth.json'), f.b)
    writeFileSync(join(f.homeOf(profile, selected.id), stamp), '{"setAt":17}')
  }
  const launch = await f.module.prepareLaunch('fern', selected)
  expect(launch.home).toBe(f.homeOf('fern', selected.id))
  expect(readFileSync(join(launch.home, 'auth.json'), 'utf8')).toBe(f.b)
  expect(f.change).not.toHaveBeenCalled()
  f.unchangedBuiltin()
})

it('a held obsolete stamp cannot prevent the selected connection from sharing its new account', async () => {
  const f = fixture(true)
  const home = f.homeOf('brobot', selected.id)
  writeFileSync(join(home, stamp), '{"setAt":17}')
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  vi.mocked(rm).mockImplementation((path, options) =>
    String(path) === join(home, stamp)
      ? Promise.reject(Object.assign(new Error('Fictional stamp hold'), { code: 'EPERM' }))
      : actual.rm(path, options),
  )
  aFakeNativeSignIn(f.b)
  const started = await f.module.auth.signIn('fern', undefined, selected)
  expect((await started.completed).success).toBe(true)
  expect(existsSync(join(home, stamp))).toBe(true)
  const launch = await f.module.prepareLaunch('fern', selected)
  expect(readFileSync(join(launch.home, 'auth.json'), 'utf8')).toBe(f.b)
  expect(f.change).not.toHaveBeenCalled()
  f.unchangedBuiltin()
})

it('an unpublished named route cannot adopt a link to the built-in sign-in or report it ready', async () => {
  const f = fixture()
  const own = f.homeOf('brobot', selected.id)
  const builtin = join(f.homeOf('brobot'), 'auth.json')
  unlinkSync(join(own, 'auth.json'))
  symlinkSync(builtin, join(own, 'auth.json'))
  const probe = vi.spyOn(codex, 'probeCodexAuthInHome')
  expect((await f.module.auth.check('fern', undefined, selected)).state).toBe('absent')
  expect(probe).not.toHaveBeenCalled()
  await expect(f.module.prepareLaunch('fern', selected)).rejects.toBeInstanceOf(
    codex.NoCodexSignInOnThisComputerError,
  )
  f.unchangedBuiltin()
  aFakeNativeSignIn(f.b)
  expect((await (await f.module.auth.signIn('fern', undefined, selected)).completed).success).toBe(
    true,
  )
  const launch = await f.module.prepareLaunch('fern', selected)
  expect(readFileSync(join(launch.home, 'auth.json'), 'utf8')).toBe(f.b)
  // Renewing the named file cannot overwrite the built-in file it used to link to.
  writeFileSync(join(own, 'auth.json'), f.c)
  f.unchangedBuiltin()
})

it('a Windows named Settings copy can renew its account but cannot publish another account implicitly', async () => {
  const f = fixture(true)
  aFakeNativeSignIn(f.b)
  expect((await (await f.module.auth.signIn('fern', undefined, selected)).completed).success).toBe(
    true,
  )
  const launch = await f.module.prepareLaunch('fern', selected)
  const own = f.homeOf('brobot', selected.id)
  writeFileSync(join(own, 'auth.json'), f.c)
  await f.module.prepareLaunch('brobot', selected)
  expect(readFileSync(join(own, 'auth.json'), 'utf8')).toBe(f.b)
  expect(readFileSync(join(launch.home, 'auth.json'), 'utf8')).toBe(f.b)
  const renewed = JSON.stringify({ ...JSON.parse(f.b), last_refresh: '2026-11-25T08:00:00Z' })
  writeFileSync(join(own, 'auth.json'), renewed)
  await f.module.prepareLaunch('brobot', selected)
  expect(readFileSync(join(launch.home, 'auth.json'), 'utf8')).toBe(renewed)
  f.unchangedBuiltin()
})

it('checking a published named account probes its source without joining or rewriting homes', async () => {
  const f = fixture()
  aFakeNativeSignIn(f.b)
  expect((await (await f.module.auth.signIn('fern', undefined, selected)).completed).success).toBe(
    true,
  )
  const own = f.homeOf('brobot', selected.id)
  unlinkSync(join(own, 'auth.json'))
  const builtin = join(f.homeOf('brobot'), 'auth.json')
  symlinkSync(builtin, join(own, 'auth.json'))
  const before = readlinkSync(join(own, 'auth.json'))
  const share = vi.spyOn(codex, 'shareCodexSignIn')
  const probe = vi
    .spyOn(codex, 'probeCodexAuthInHome')
    .mockResolvedValue({ state: 'usable', login: 'account', expiresAt: null })
  expect((await f.module.auth.check('fern', undefined, selected)).state).toBe('usable')
  expect(share).not.toHaveBeenCalled()
  expect(probe).toHaveBeenCalledExactlyOnceWith(
    expect.any(Function),
    expect.stringContaining(join('codex-sign-ins', 'workspace')),
    own,
    undefined,
  )
  expect(readlinkSync(join(own, 'auth.json'))).toBe(before)
  f.unchangedBuiltin()
})

for (const named of [false, true]) {
  it(`an explicit ${named ? 'named' : 'built-in'} sign-in replaces an unstamped disk key with its published account`, async () => {
    const f = fixture()
    const route = named ? selected : { ...selected, id: 'codex:sign-in' }
    const expected = named ? f.b : f.a
    if (named) {
      aFakeNativeSignIn(f.b)
      expect(
        (await (await f.module.auth.signIn('fern', undefined, selected)).completed).success,
      ).toBe(true)
    } else await f.module.home.prepare('brobot')
    const home = f.homeOf('fern', named ? selected.id : undefined)
    writeFileSync(
      join(home, 'auth.json'),
      JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: 'fictional-unstamped-key' }),
    )
    const launch = await f.module.prepareLaunch('fern', route)
    expect(readFileSync(join(launch.home, 'auth.json'), 'utf8')).toBe(expected)
    expect(f.change).not.toHaveBeenCalled()
  })
}

it('an unpublished named sign-in cannot run an unstamped disk key', async () => {
  const f = fixture()
  const home = f.homeOf('fern', selected.id)
  writeFileSync(
    join(home, 'auth.json'),
    JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: 'fictional-unstamped-key' }),
  )
  await expect(f.module.prepareLaunch('fern', selected)).rejects.toBeInstanceOf(
    codex.NoCodexSignInOnThisComputerError,
  )
  expect(f.change).not.toHaveBeenCalled()
  f.unchangedBuiltin()
})

it('a denied Windows link followed by an unreadable publication cannot launch the disk key', async () => {
  const f = fixture(true)
  aFakeNativeSignIn(f.b)
  expect((await (await f.module.auth.signIn('fern', undefined, selected)).completed).success).toBe(
    true,
  )
  const home = f.homeOf('fern', selected.id)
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
