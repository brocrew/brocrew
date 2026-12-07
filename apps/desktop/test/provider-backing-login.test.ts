import { EventEmitter } from 'node:events'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthState } from '@brobot2/runtime'
import * as claude from '../src/main/connections/claude/subscription'
import { askedOnceAMoment } from '../src/main/connections/claude/subscription'
import { createProviderModules } from '../src/main/providers'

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

class Child extends EventEmitter {
  kill = vi.fn<(signal: NodeJS.Signals) => boolean>(() => true)
}
type Spawn = (
  file: string,
  args: readonly string[],
  options: { stdio: 'ignore'; windowsHide: true },
) => Child
type MacProbe = (signal?: AbortSignal, spawn?: Spawn) => Promise<boolean | undefined>
function macProbe(): MacProbe {
  const probe = Reflect.get(claude, 'machineLoginPresence') as MacProbe | undefined
  expect(probe, 'the metadata-only Mac probe').toBeDefined()
  if (probe === undefined) throw new Error('The metadata-only Mac probe is absent')
  return probe
}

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
function modules(presence: () => Promise<boolean | undefined>) {
  const auth = { keyStatus: () => ({ set: true }), key: native.read }
  Reflect.set(auth, 'platform', 'darwin')
  Reflect.set(auth, 'loginPresence', presence)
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
    },
  ).access
}

describe('the login behind a saved key', () => {
  it.each([true, false, undefined])(
    'reports Mac presence %s without opening the key or login',
    async (present) => {
      const presence = vi.fn(async () => present)
      const bound = modules(presence)
      expect(presence).not.toHaveBeenCalled()
      const signal = new AbortController().signal
      const state = await bound.claude.auth.check('fern', signal)
      expect(state).toMatchObject({ state: 'usable', login: 'api-key' })
      expect((state as { loginBehindTheKey?: boolean }).loginBehindTheKey).toBe(present)
      expect(presence).toHaveBeenCalledWith(signal)
      expect(native.read).not.toHaveBeenCalled()
    },
  )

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
      const bound = modules(async () => undefined)
      const state = await bound.codex.auth.check('fern')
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

describe('metadata-only Mac lookup', () => {
  it.each([
    [0, true],
    [44, false],
    [1, undefined],
    [null, undefined],
  ] as const)('classifies exit %s without reading either stream', async (code, expected) => {
    const probe = macProbe()
    const child = new Child()
    const spawn = vi.fn(() => child)
    const result = probe(undefined, spawn)
    expect(spawn).toHaveBeenCalledExactlyOnceWith(
      '/usr/bin/security',
      ['find-generic-password', '-s', 'Claude Code-credentials'],
      { stdio: 'ignore', windowsHide: true },
    )
    child.emit('close', code)
    expect(await result).toBe(expected)
    expect(child.kill).not.toHaveBeenCalled()
    expect(native.read).not.toHaveBeenCalled()
  })

  it('kills a timed out lookup once and keeps ownership until close', async () => {
    vi.useFakeTimers()
    const probe = macProbe()
    const child = new Child()
    const settled = vi.fn()
    const result = probe(undefined, () => child).then((value) => {
      settled(value)
      return value
    })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(child.kill).toHaveBeenCalledExactlyOnceWith('SIGKILL')
    expect(settled).not.toHaveBeenCalled()
    child.emit('close', 0)
    expect(await result).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('aborts without claiming absence, and never starts an already cancelled lookup', async () => {
    const probe = macProbe()
    const child = new Child()
    const cancel = new AbortController()
    const spawn = vi.fn(() => child)
    const result = probe(cancel.signal, spawn)
    cancel.abort()
    expect(child.kill).toHaveBeenCalledExactlyOnceWith('SIGKILL')
    child.emit('close', 44)
    expect(await result).toBeUndefined()
    expect(await probe(cancel.signal, spawn)).toBeUndefined()
    expect(spawn).toHaveBeenCalledTimes(1)
  })

  it('keeps spawn failure unknown even if a child later closes with zero', async () => {
    const probe = macProbe()
    const child = new Child()
    const result = probe(undefined, () => child)
    child.emit('error', new Error('fictional spawn failure'))
    child.emit('close', 0)
    expect(await result).toBeUndefined()
    expect(
      await probe(undefined, () => {
        throw new Error('fictional synchronous failure')
      }),
    ).toBeUndefined()
  })
})

describe('which answers are about the program’s own login', () => {
  it('a Claude sign-in check answers for that login even with a key saved', async () => {
    const login = { claudeAiOauth: { accessToken: 'fictional', expiresAt: Date.now() + 3_600_000 } }
    vi.mocked(native.read).mockImplementationOnce(
      () => Promise.resolve(JSON.stringify(login)) as never,
    )
    const bound = modules(async () => true)
    const state = await bound.claude.auth.check('fern', undefined, {
      id: 'claude:sign-in',
      provider: 'claude',
      name: 'subscription',
      authMethod: 'sign-in',
      credentialSource: 'provider-sign-in',
      baseUrl: null,
      enabled: true,
      contractVersion: 1,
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
    const bound = modules(async () => undefined)
    expect(await bound.codex.auth.check('fern')).toBe(state)
    expect(native.read).not.toHaveBeenCalled()
  })

  it('looks for no sign-in when a usable key probe answers after abort', async () => {
    const cancelled = new AbortController()
    cancelled.abort()
    const bound = modules(async () => undefined)
    const state = await bound.codex.auth.check('fern', cancelled.signal)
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
