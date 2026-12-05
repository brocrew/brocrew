import { signInFact } from '../../src/renderer/src/composables/useProfileSignIn'
import { desktopProviderApi } from '../../src/renderer/src/client-provider/window'
import { localFormat } from '../../src/shared/local-time'
import { expect, it, vi } from 'vitest'
import { defineComponent, h, ref, type Component } from 'vue'
import { compatibilityConnectionId, providerDescriptor, type Provider } from '@brobot2/shared'
import ProviderCard from '../../src/renderer/src/components/ProviderCard.vue'
import { createProviderAccess } from '../../src/renderer/src/lib/provider-access'
import type {
  ApiKeyStatus,
  AuthState,
  RuntimeBridge,
  ProviderUsageReading,
} from '../../src/shared/runtime-ipc'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import { providerConnectionFixtures } from '../../look/fixtures/providers'
import { CAPABILITY_FIXTURE } from '../provider-capability-fixture'
import { mount, visible, type Mounted } from './harness'
import {
  providerConditions,
  readProviderLimit,
  type ProviderCondition,
} from '../../src/shared/provider-limit'
import {
  providerCardReadingProps,
  providerLaunchFixture,
  settleProviderLaunch as settle,
} from './provider-launch.fixture'

providerLaunchFixture()

const ACCOUNT: AuthState = { state: 'usable', login: 'account', expiresAt: null }
const KEY: AuthState = {
  state: 'usable',
  login: 'api-key',
  expiresAt: null,
  loginBehindTheKey: true,
}
const STALE: AuthState = { state: 'stale', reason: 'The fictional subscription has expired.' }

type Options = {
  unreadable?: boolean
  saved?: boolean
  signIn?: AuthState
  readings?: readonly ProviderUsageReading[]
  limit?: ProviderCondition | null
  /** A start with nothing picked runs on the key, not on the subscription. */
  startsOnTheKey?: boolean
}
async function drawer(provider: Provider, options: Options = {}) {
  Reflect.deleteProperty(window.api, 'providerSetup')
  const id = compatibilityConnectionId(provider, 'sign-in')
  const saved = options.saved ?? true
  const status: ApiKeyStatus = {
    provider,
    set: saved,
    setAt: saved ? 1 : null,
    inUse: saved && !options.unreadable,
    ...(options.unreadable
      ? {
          readState: 'unreadable' as const,
          unreadableReason: 'The fictional saved key cannot be read.',
        }
      : {}),
  }
  const legacy: AuthState = options.unreadable
    ? { state: 'absent', reason: 'The fictional saved key cannot be read.' }
    : saved
      ? KEY
      : STALE
  const auth = vi.fn<RuntimeBridge['checkProviderAuth']>(async (input) =>
    input.connectionId === id ? (options.signIn ?? ACCOUNT) : legacy,
  )
  const keyStatus = vi.fn<RuntimeBridge['apiKeyStatus']>(async () => status)
  window.api.runtime.checkProviderAuth = auth
  window.api.runtime.apiKeyStatus = keyStatus
  const rows = providerConnectionFixtures()
    .filter((row) => row.provider === provider)
    .map((row) => ({
      ...row,
      name: row.authMethod === 'sign-in' ? 'Fictional sign-in' : 'Fictional key',
    }))
  window.api.runtime.providerConnections = async () => rows
  if (options.startsOnTheKey) {
    window.api.runtime.connectionViews = async () =>
      rows.map((row) => ({
        id: row.id,
        provider,
        kind: `${provider}-${row.authMethod === 'api-key' ? 'api-key' : 'subscription'}`,
        name: row.name,
        status: { state: 'unknown' as const, reason: 'Not asked.' },
        ...(row.authMethod === 'api-key' ? { isDefault: true as const } : {}),
      }))
  }
  const copy = vi.fn<RuntimeBridge['reprovisionProviderAuth']>(async () => 'replaced' as const)
  const signIn = vi.fn<RuntimeBridge['signInProvider']>(async () => ({
    success: false,
    state: STALE,
    detail: 'Fictional sign-in cancelled.',
  }))
  const cancel = vi.fn<RuntimeBridge['cancelProviderSignIn']>(async () => {})
  window.api.runtime.reprovisionProviderAuth = copy
  window.api.runtime.signInProvider = signIn
  window.api.runtime.cancelProviderSignIn = cancel
  const remove = vi.spyOn(window.api.runtime, 'removeApiKey')
  const save = vi.spyOn(window.api.runtime, 'setApiKey')
  const overview = createProviderAccess(
    () => provider,
    () => {},
    () => window.api.runtime,
    (pair) => signInFact(pair, desktopProviderApi),
  )
  overview.keyStatus.value = status
  overview.auth.value = legacy
  const capabilities =
    provider === 'claude'
      ? {
          ...CAPABILITY_FIXTURE,
          claude: {
            ...CAPABILITY_FIXTURE.claude,
            loginRenewalMessage: { state: 'available' as const },
          },
        }
      : CAPABILITY_FIXTURE
  const revision = ref(0)
  const props = {
    provider,
    descriptor: providerDescriptor(provider),
    access: overview,
    capabilities,
    ...providerCardReadingProps(options.readings ?? []),
    limit: options.limit ?? null,
    limitsRead: true,
    clock: Date.now(),
    version: { version: 'fictional' },
  }
  const card: Component = ProviderCard
  const cardRef = ref<{ beginSetup: () => void } | null>(null)
  const Frame = defineComponent(
    () => () => h(card, { ...props, loginMoved: revision.value, ref: cardRef }),
  )
  const m = mount(Frame, {}, { width: 760, height: 1400 })
  await settle()
  return {
    m,
    cardRef,
    id,
    auth,
    keyStatus,
    overview,
    legacy,
    copy,
    signIn,
    cancel,
    remove,
    save,
    refresh: () => {
      revision.value++
    },
  }
}

function entry(m: Mounted, name: string): HTMLElement {
  const row = m
    .all('provider-connection')
    .find((one) => one.querySelector('strong')?.textContent === name)
  expect(row, `the ${name} connection entry`).toBeDefined()
  return row!
}
/** The open connection's named fact, such as its kind. */
const fact = (row: HTMLElement, label: string): string | undefined =>
  [...row.querySelectorAll('.facts > div')]
    .find((one) => one.querySelector('dt')?.textContent === label)
    ?.querySelector('dd')
    ?.textContent?.trim()
const state = (row: HTMLElement) =>
  `${fact(row, 'Kind')} · ${row.querySelector('[data-cy=connection-status]')?.textContent?.trim()}`

for (const provider of ['claude', 'codex'] as const) {
  for (const unreadable of [false, true]) {
    it(`${provider}: reads the sign-in row independently of a ${unreadable ? 'unreadable' : 'saved'} key and supplied global access`, async () => {
      const f = await drawer(provider, { unreadable })
      // Each connection is asked about once, by its own name.
      expect(f.auth).toHaveBeenCalledTimes(2)
      for (const connectionId of [f.id, compatibilityConnectionId(provider, 'api-key')]) {
        expect(f.auth).toHaveBeenCalledWith({
          provider,
          profileId: DEFAULT_PROFILE_ID,
          connectionId,
        })
      }
      const login = entry(f.m, 'Fictional sign-in')
      expect(state(login)).toBe('Subscription · Ready')
      expect(login.textContent).not.toContain('Runs on the saved API key')
      expect(login.textContent).not.toContain('Models not checked.')
      expect(state(entry(f.m, 'Fictional key'))).toBe(
        unreadable ? 'API key · API key needs attention' : 'API key · Ready',
      )
      // The subscription is what a start with nothing picked runs on, so the overview shows it.
      expect(f.overview.auth.value).toEqual(ACCOUNT)
      expect(f.keyStatus).not.toHaveBeenCalled()
      expect(f.remove).not.toHaveBeenCalled()
      expect(f.save).not.toHaveBeenCalled()
    })
  }

  it(`${provider}: a global usable key does not make the stale sign-in row ready`, async () => {
    const f = await drawer(provider, { signIn: STALE })
    expect(state(entry(f.m, 'Fictional sign-in'))).toBe('Subscription · Needs sign-in')
    expect(entry(f.m, 'Fictional sign-in').textContent).toContain(STALE.reason)
    const before = f.auth.mock.calls.length
    f.m.q('sign-in-check').click()
    await settle()
    expect(f.auth.mock.calls.slice(before)).toEqual([
      [
        {
          provider,
          profileId: DEFAULT_PROFILE_ID,
          connectionId: f.id,
          ...(providerDescriptor(provider).signIn.manualProbe ? { probe: true } : {}),
        },
      ],
    ])
    expect(f.overview.auth.value).toEqual(STALE)
  })

  it(`${provider}: describes the key connection without claiming it outranks the sign-in`, async () => {
    const f = await drawer(provider)
    const key = entry(f.m, 'Fictional key')
    expect(key.textContent).not.toContain('outranks')
    expect(fact(key, 'Saved')).toBeDefined()
    if (provider === 'claude') {
      expect(f.m.host.querySelector('[data-cy=provider-login-renewal]')).toBeNull()
    }
    expect(f.remove).not.toHaveBeenCalled()
  })

  it(`${provider}: an empty key entry describes an explicit connection choice`, async () => {
    const f = await drawer(provider, { saved: false })
    // The page asks about the connection it reads; with no key that is the sign-in.
    await f.overview.check()
    await settle()
    // A key that isn't saved is not listed; the add menu offers one.
    expect(f.m.all('provider-connection')).toHaveLength(1)
    f.m.q('connection-add').click()
    await settle()
    f.m.q('connection-add-api-key').click()
    await settle()
    expect(f.m.host.querySelector('[data-cy=provider-key-none]')).toBeNull()
    expect((f.m.q('provider-key-input') as HTMLInputElement).placeholder).toContain('API key')
    expect(state(entry(f.m, 'Fictional sign-in'))).toBe('Subscription · Ready')
    expect(f.overview.auth.value).toEqual(ACCOUNT)
    expect(f.save).not.toHaveBeenCalled()
    expect(f.remove).not.toHaveBeenCalled()
  })

  it(`${provider}: a saved key cannot enable Check for a stale sign-in setup`, async () => {
    const f = await drawer(provider, { signIn: STALE })
    // Set up from the body while it offers it, else as the drawer's options menu does.
    if (f.m.all('provider-set-up').length) f.m.q('provider-set-up').click()
    else f.cardRef.value!.beginSetup()
    await settle()
    const before = f.auth.mock.calls.slice()
    const check = f.m.q('setup-check') as HTMLButtonElement
    expect(check.disabled).toBe(true)
    check.click()
    await settle()
    expect(f.auth.mock.calls).toEqual(before)
    expect(f.save).not.toHaveBeenCalled()
    expect(f.remove).not.toHaveBeenCalled()
  })
}

for (const saved of [false, true]) {
  for (const operation of ['copy', 'sign-in'] as const) {
    it(`Codex ${operation}: sends the builtin sign-in ID with saved-key=${saved}`, async () => {
      const f = await drawer('codex', { saved, signIn: STALE })
      const button = f.m.q(
        operation === 'copy' ? 'sign-in-reprovision' : 'sign-in-start',
      ) as HTMLButtonElement
      expect(button.disabled).toBe(false)
      button.click()
      await settle()
      expect(operation === 'copy' ? f.copy : f.signIn).toHaveBeenCalledExactlyOnceWith({
        provider: 'codex',
        profileId: DEFAULT_PROFILE_ID,
        connectionId: f.id,
      })
      expect(f.remove).not.toHaveBeenCalled()
      expect(f.save).not.toHaveBeenCalled()
    })
  }
}

it('Codex manual cancellation remains provider/profile scoped while a row sign-in is pending', async () => {
  const f = await drawer('codex', { saved: false, signIn: STALE })
  let finish!: (value: Awaited<ReturnType<RuntimeBridge['signInProvider']>>) => void
  f.signIn.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  f.m.q('sign-in-start').click()
  await settle()
  f.m.q('sign-in-cancel').click()
  await settle()
  expect(f.cancel).toHaveBeenCalledExactlyOnceWith({
    provider: 'codex',
    profileId: DEFAULT_PROFILE_ID,
  })
  finish({ success: false, state: STALE, detail: 'Fictional sign-in cancelled.' })
  await settle()
  expect(f.m.all('sign-in-cancel')).toHaveLength(0)
  expect(f.remove).not.toHaveBeenCalled()
  expect(f.save).not.toHaveBeenCalled()
})

it('coalesces notice-driven row checks behind a pending sign-in without changing global auth', async () => {
  const f = await drawer('codex', { saved: false, signIn: STALE })
  f.auth.mockClear()
  let finish!: (value: Awaited<ReturnType<RuntimeBridge['signInProvider']>>) => void
  f.signIn.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  f.m.q('sign-in-start').click()
  await settle()
  f.refresh()
  await settle()
  f.refresh()
  await settle()
  expect(f.auth).not.toHaveBeenCalled()
  expect(f.signIn).toHaveBeenCalledTimes(1)
  expect((f.m.q('sign-in-start') as HTMLButtonElement).disabled).toBe(true)
  expect(f.overview.auth.value).toEqual(f.legacy)
  finish({ success: false, state: STALE, detail: 'Fictional sign-in settled.' })
  await settle()
  expect(f.auth).toHaveBeenCalledExactlyOnceWith({
    provider: 'codex',
    profileId: DEFAULT_PROFILE_ID,
    connectionId: f.id,
  })
  expect(f.overview.auth.value).toEqual(f.legacy)
  expect(f.cancel).not.toHaveBeenCalled()
})

it('a successful scoped probe remains ready when the independent overview refresh fails', async () => {
  const f = await drawer('claude', { signIn: STALE, startsOnTheKey: true })
  f.auth.mockClear()
  f.auth.mockImplementation(async (input) => {
    if (input.connectionId === f.id) return ACCOUNT
    throw new Error('The fictional overview read failed.')
  })
  f.m.q('sign-in-check').click()
  await settle()
  expect(state(entry(f.m, 'Fictional sign-in'))).toBe('Subscription · Ready')
  expect(f.overview.auth.value).toEqual({
    state: 'unknown',
    reason: 'The fictional overview read failed.',
  })
  expect(f.auth.mock.calls).toEqual([
    [{ provider: 'claude', profileId: DEFAULT_PROFILE_ID, connectionId: f.id, probe: true }],
    [
      {
        provider: 'claude',
        profileId: DEFAULT_PROFILE_ID,
        connectionId: compatibilityConnectionId('claude', 'api-key'),
      },
    ],
  ])
  expect(f.save).not.toHaveBeenCalled()
  expect(f.remove).not.toHaveBeenCalled()
})

it('keeps the localized expiry on the builtin sign-in entry', async () => {
  const expiresAt = Date.UTC(2026, 11, 15, 12)
  const { m } = await drawer('codex', {
    signIn: { state: 'usable', login: 'account', expiresAt },
  })
  const day = localFormat({ day: 'numeric', month: 'long', year: 'numeric' })(expiresAt)
  expect(fact(entry(m, 'Fictional sign-in'), 'Until')).toBe(day)
  expect(entry(m, 'Fictional key').textContent).not.toContain(day)
})

function warnedReading(
  provider: Provider,
  connectionId: string | undefined,
  usedPercent: number,
): ProviderUsageReading {
  const now = Date.now()
  const resetsAt = now + 3_600_000
  return {
    ...(connectionId === undefined ? {} : { connectionId }),
    window: 'seven_day',
    usedPercent,
    resetsAt,
    at: now,
    period: { word: 'weekly', durationMs: 7 * 24 * 3_600_000, bucket: false, bucketName: null },
    warning: {
      ...readProviderLimit(
        `${provider} is approaching its rate limit (seven_day) — ${usedPercent}% used; resets ${new Date(resetsAt).toISOString()}`,
        now,
      )!,
      meaning: { word: 'weekly', used: usedPercent, untimed: false },
    },
  }
}

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: an unattributed reported stop is said at the top of the subscription's pane`, async () => {
    const stop = {
      ...readProviderLimit(`${provider} is rate-limited (seven_day)`, Date.now())!,
      meaning: { word: 'weekly', used: null, untimed: true },
    }
    const own = {
      ...warnedReading(provider, compatibilityConnectionId(provider, 'sign-in'), 29),
      warning: null,
    }
    const f = await drawer(provider, {
      readings: [own],
      limit: providerConditions([stop], Date.now())[0]!,
    })
    const header = f.m.q('provider-at-limit')
    expect(visible(header)).toBe(true)
    expect(header.textContent).toContain('At its limit')
    expect(header.getAttribute('title')).toContain(stop.said)
    expect(entry(f.m, 'Fictional sign-in').contains(header)).toBe(true)
  })
}
