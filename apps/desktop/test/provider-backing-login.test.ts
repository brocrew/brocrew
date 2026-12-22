import { idleOpencode } from './helpers/idle-opencode'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthState } from '@brobot2/runtime'
import { askedOnceAMoment } from '../src/main/connections/claude/subscription'
import { createProviderModules } from '../src/main/providers'
import { aSignInRecord } from './helpers/a-door'

const native = vi.hoisted(() => ({
  read: vi.fn((): never => {
    throw new Error('No credential contents may be read')
  }),
  codex: vi.fn<() => Promise<AuthState>>(async () => ({
    state: 'usable' as const,
    login: 'api-key' as const,
    expiresAt: null,
  })),
}))
vi.mock('node:fs', async (original) => ({
  ...(await original<typeof import('node:fs')>()),
  readFileSync: native.read,
}))
vi.mock('@brobot2/runtime/claude', async (original) => ({
  ...(await original<typeof import('@brobot2/runtime/claude')>()),
  defaultKeychainReaderForALaunch: native.read,
}))

vi.mock('@brobot2/runtime/codex', async (original) => ({
  ...(await original<typeof import('@brobot2/runtime/codex')>()),
  probeCodexAuthInHome: native.codex,
}))

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'fictional-backing-login-'))
  native.read.mockClear()
  native.codex.mockClear()
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(root, { recursive: true, force: true })
})
function modules() {
  const auth = { keyStatus: () => ({ set: true }), key: native.read }
  Reflect.set(auth, 'platform', 'darwin')
  return createProviderModules(
    (provider) => ({
      managedRoot: join(root, 'managed'),
      defaultProfile: 'fern',
      homeOf: (profile) => join(root, 'managed', 'default', profile, provider),
      profiles: () => ['fern'],
      assertMayOpen: () => {},
    }),
    {
      claude: { runtime: { program: native.read }, home: {}, auth },
      codex: {
        runtime: { command: native.read },
        home: {},
        auth: {
          command: () => '/fictional/codex',
        },
      },
      opencode: idleOpencode,
    },
  ).access
}

describe('the login behind a saved key', () => {
  it.each([true, false])(
    'counts only the workspace’s shared Codex sign-in, present=%s, never a key-written profile',
    async (present) => {
      if (present) {
        const kept = join(root, 'managed', 'codex-sign-ins', 'workspace')
        mkdirSync(kept, { recursive: true })
        writeFileSync(join(kept, 'auth.json'), 'fictional content that must not be opened')
      }
      const profile = join(root, 'managed', 'default', 'fern', 'codex')
      mkdirSync(profile, { recursive: true })
      writeFileSync(join(profile, 'auth.json'), 'fictional key-written profile')
      const bound = modules()
      const state = await bound.codex.auth.check('fern', undefined, aSignInRecord('codex'))
      // A key-written profile is no sign-in unless the workspace keeps one behind it.
      expect(state).toMatchObject(
        present
          ? { state: 'usable', login: 'api-key', loginBehindTheKey: true, notTheProgramLogin: true }
          : { state: 'absent' },
      )
      if (!present) expect(state).not.toHaveProperty('notTheProgramLogin')
      expect(native.read).not.toHaveBeenCalled()
    },
  )
})

describe('which answers are about the program’s own login', () => {
  it('a Claude sign-in check answers for that login even with a key saved', async () => {
    const login = { claudeAiOauth: { accessToken: 'fictional', expiresAt: Date.now() + 3_600_000 } }
    vi.mocked(native.read).mockImplementationOnce(
      () => Promise.resolve(JSON.stringify(login)) as never,
    )
    const bound = modules()
    const state = await bound.claude.auth.check('fern', undefined, {
      id: 'claude:sign-in',
      provider: 'claude',
      name: 'subscription',
      authMethod: 'sign-in',
      credentialSource: 'provider-sign-in',
      enabled: true,
    })
    expect(state).toMatchObject({ state: 'usable', login: 'account' })
    expect(state).not.toHaveProperty('notTheProgramLogin')
  })
})

describe('Codex presence is read only for a live key check', () => {
  it.each([
    { state: 'usable', login: 'account', expiresAt: null },
    { state: 'absent', reason: 'fictional missing login' },
    { state: 'unknown', reason: 'fictional failed probe' },
  ] as AuthState[])('answers $state / $login as Codex said it', async (state) => {
    native.codex.mockResolvedValueOnce(state)
    const bound = modules()
    expect(await bound.codex.auth.check('fern', undefined, aSignInRecord('codex'))).toBe(state)
    expect(native.read).not.toHaveBeenCalled()
  })

  it('looks for no sign-in when a usable key probe answers after abort', async () => {
    const cancelled = new AbortController()
    cancelled.abort()
    const bound = modules()
    const state = await bound.codex.auth.check('fern', cancelled.signal, aSignInRecord('codex'))
    expect(state).toMatchObject({ state: 'usable', login: 'api-key' })
    expect(state).not.toHaveProperty('loginBehindTheKey')
    expect(native.read).not.toHaveBeenCalled()
  })
})

it('asks whether a sign-in is here once for the reads that come together', () => {
  let at = 1_000
  const ask = vi.fn(() => true)
  const held = askedOnceAMoment(ask, () => at)

  expect(held()).toBe(true)
  at += 1_999
  expect(held()).toBe(true)
  expect(ask).toHaveBeenCalledTimes(1)

  ask.mockReturnValue(false)
  at += 1
  expect(held()).toBe(false)
  expect(ask).toHaveBeenCalledTimes(2)
})
