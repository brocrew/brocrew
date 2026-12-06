import { connectedProviderReads } from './lib/connected-provider-reads'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_PROFILE_ID, type RuntimeBridge } from '../src/shared/runtime-ipc'
import { createProviderAccess } from '../src/renderer/src/lib/provider-access'
import { ownSignInFacts } from '../src/renderer/src/lib/sign-in-gesture'

function fixture() {
  const runtime = connectedProviderReads()
  const changed = vi.fn()
  return {
    runtime,
    changed,
    access: createProviderAccess(
      () => 'claude',
      changed,
      () => runtime,
      ownSignInFacts(),
    ),
  }
}
describe('the list and provider controls share one serialized login reading', () => {
  it('only an explicit probe sends the probe flag', async () => {
    const { access, runtime } = fixture()
    await access.check(true)
    expect(runtime.checkProviderAuth).toHaveBeenCalledExactlyOnceWith({
      provider: 'claude',
      profileId: DEFAULT_PROFILE_ID,
      connectionId: 'claude:sign-in',
      probe: true,
    })
  })

  it('retains an explicit probe queued behind a passive reading', async () => {
    const { access, runtime } = fixture()
    let release!: (value: Awaited<ReturnType<RuntimeBridge['checkProviderAuth']>>) => void
    runtime.checkProviderAuth.mockImplementationOnce(
      () =>
        new Promise((done) => {
          release = done
        }),
    )
    const first = access.check()
    await access.check(true)
    await vi.waitFor(() => expect(runtime.checkProviderAuth).toHaveBeenCalledTimes(1))
    release({ state: 'usable', login: 'account', expiresAt: null })
    await first
    await vi.waitFor(() => expect(runtime.checkProviderAuth).toHaveBeenCalledTimes(2))
    expect(runtime.checkProviderAuth.mock.calls[0]?.[0]).toEqual({
      provider: 'claude',
      profileId: DEFAULT_PROFILE_ID,
      connectionId: 'claude:sign-in',
    })
    expect(runtime.checkProviderAuth).toHaveBeenLastCalledWith({
      provider: 'claude',
      profileId: DEFAULT_PROFILE_ID,
      connectionId: 'claude:sign-in',
      probe: true,
    })
  })
  it('sends plain provider/profile arguments and shares the returned readings', async () => {
    const { runtime, changed, access } = fixture()
    await Promise.all([access.check(), access.readKey()])
    expect(runtime.checkProviderAuth).toHaveBeenCalledExactlyOnceWith({
      provider: 'claude',
      profileId: DEFAULT_PROFILE_ID,
      connectionId: 'claude:sign-in',
    })
    // A check no longer reads the key to choose a connection.
    expect(runtime.apiKeyStatus).toHaveBeenCalledExactlyOnceWith({ provider: 'claude' })
    expect(access.auth.value).toMatchObject({ state: 'usable', login: 'account' })
    expect(access.keyStatus.value).toMatchObject({ set: false })
    expect(changed).not.toHaveBeenCalled()
  })
  it('coalesces login notices received during a gesture into one check after it settles', async () => {
    const { runtime, changed, access } = fixture()
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const copying = access.withGesture('copying', () => held)
    await access.check()
    await access.check()
    expect(access.authBusy.value).toBe('copying')
    expect(runtime.checkProviderAuth).not.toHaveBeenCalled()
    release()
    await copying
    await vi.waitFor(() => expect(access.authBusy.value).toBe('idle'))
    expect(runtime.checkProviderAuth).toHaveBeenCalledTimes(1)
    expect(changed).toHaveBeenCalledTimes(1)
  })
  it('admits no second gesture while one is out, even if it later fails', async () => {
    const { changed, access } = fixture()
    let reject!: (error: Error) => void
    const held = new Promise<void>((_resolve, fail) => {
      reject = fail
    })
    const first = access.withGesture('signing-in', () => held)
    const outcome = first.catch((error: unknown) => error)
    const second = vi.fn(async () => {})
    await access.withGesture('copying', second)
    expect(second).not.toHaveBeenCalled()
    reject(new Error('Fictional sign-in failed.'))
    expect(await outcome).toBeInstanceOf(Error)
    expect(access.authBusy.value).toBe('idle')
    expect(changed).toHaveBeenCalledTimes(1)
  })
  it('keeps the last key status while recording a failed refresh', async () => {
    const { runtime, access } = fixture()
    await access.readKey()
    const previous = access.keyStatus.value
    runtime.apiKeyStatus.mockRejectedValueOnce(new Error('Fictional key status unavailable.'))
    await access.readKey()
    expect(access.keyStatus.value).toBe(previous)
    expect(access.keyError.value).toBe('Fictional key status unavailable.')
    await access.readKey()
    expect(access.keyError.value).toBeNull()
  })
  it('reports an unknown login when the bridge check fails', async () => {
    const { runtime, access } = fixture()
    runtime.checkProviderAuth.mockRejectedValueOnce(new Error('Fictional service unavailable.'))
    await access.check()
    expect(access.auth.value).toEqual({
      state: 'unknown',
      reason: 'Fictional service unavailable.',
    })
    expect(access.authBusy.value).toBe('idle')
  })
})

describe('a check that ran out of time', () => {
  const late = { state: 'unknown', reason: 'Fictional check timed out.', timedOut: true } as const

  it('leaves a working sign-in as it was, and says it ran out of time', async () => {
    const { runtime, access } = fixture()
    await access.check()
    const working = access.auth.value
    runtime.checkProviderAuth.mockResolvedValueOnce(late)
    await access.check(true)
    expect(access.auth.value).toBe(working)
    expect(access.unanswered.value).toBe('Fictional check timed out.')
    await access.check()
    expect(access.unanswered.value).toBeNull()
  })

  it('is the reading where no working sign-in was held', async () => {
    const { runtime, access } = fixture()
    runtime.checkProviderAuth.mockResolvedValueOnce(late)
    await access.check()
    expect(access.auth.value).toEqual(late)
    expect(access.unanswered.value).toBeNull()
  })

  it('does not hide an answer that could not be had for another reason', async () => {
    const { runtime, access } = fixture()
    await access.check()
    runtime.checkProviderAuth.mockResolvedValueOnce({
      state: 'unknown',
      reason: 'Fictional program did not run.',
    })
    await access.check(true)
    expect(access.auth.value).toEqual({
      state: 'unknown',
      reason: 'Fictional program did not run.',
    })
  })
})

describe('a check that could not be had for another reason', () => {
  const working = {
    state: 'usable',
    login: 'account',
    plan: 'max',
    account: 'ann@example.test',
    expiresAt: 1,
  } as const
  const unread = { state: 'unknown', reason: 'Fictional program did not run.' } as const

  it('is the reading, and keeps what the last working sign-in said beside it', async () => {
    const { runtime, access } = fixture()
    runtime.checkProviderAuth.mockResolvedValueOnce(working)
    await access.check()
    runtime.checkProviderAuth.mockResolvedValueOnce(unread)
    await access.check(true)
    expect(access.auth.value).toEqual(unread)
    expect(access.lastUsable.value).toEqual(working)
  })

  it('forgets what the last working sign-in said once the sign-in is found gone', async () => {
    const { runtime, access } = fixture()
    runtime.checkProviderAuth.mockResolvedValueOnce(working)
    await access.check()
    runtime.checkProviderAuth.mockResolvedValueOnce({ state: 'stale', reason: 'Fictional.' })
    await access.check(true)
    expect(access.lastUsable.value).toBeNull()
  })
})

it('settles a rejected auth read and its queued notice burst without leaving Checking', async () => {
  const { runtime, access } = fixture()
  let fail!: (error: Error) => void
  let finish!: (value: Awaited<ReturnType<RuntimeBridge['checkProviderAuth']>>) => void
  runtime.checkProviderAuth
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
  const first = access.check()
  await Promise.all(Array.from({ length: 50 }, () => access.check()))
  await vi.waitFor(() => expect(runtime.checkProviderAuth).toHaveBeenCalledTimes(1))
  fail(new Error('Fictional first read refused.'))
  await first
  // The queued check reads which connection it asks about before it asks.
  await vi.waitFor(() => expect(runtime.checkProviderAuth).toHaveBeenCalledTimes(2))
  expect(access.authBusy.value).toBe('checking')
  finish({ state: 'usable', login: 'account', account: 'latest@example.test', expiresAt: null })
  await vi.waitFor(() => expect(access.authBusy.value).toBe('idle'))
  expect(access.auth.value).toMatchObject({ account: 'latest@example.test' })
  expect(runtime.checkProviderAuth).toHaveBeenCalledTimes(2)
})

it('settles one provider while another provider check remains pending', async () => {
  const runtime = connectedProviderReads()
  let finish!: (value: Awaited<ReturnType<RuntimeBridge['checkProviderAuth']>>) => void
  runtime.checkProviderAuth.mockImplementation(async ({ provider }) =>
    provider === 'claude'
      ? new Promise((resolve) => {
          finish = resolve
        })
      : { state: 'usable', login: 'account', expiresAt: null },
  )
  const signIns = ownSignInFacts()
  const claude = createProviderAccess(
    () => 'claude',
    () => {},
    () => runtime,
    signIns,
  )
  const codex = createProviderAccess(
    () => 'codex',
    () => {},
    () => runtime,
    signIns,
  )
  const pending = claude.check()
  await codex.check()
  expect(codex.authBusy.value).toBe('idle')
  expect(claude.authBusy.value).toBe('checking')
  finish({ state: 'usable', login: 'account', expiresAt: null })
  await pending
  expect(claude.authBusy.value).toBe('idle')
})
