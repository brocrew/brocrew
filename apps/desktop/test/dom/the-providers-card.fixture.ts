import { providerConnectionFixtures } from '../../look/fixtures/providers'
import { createModelLists } from '../lib/provider-launch-fixture'
import { compatibilityConnectionId, providerDescriptor } from '@brobot2/shared'
import type { ModelList } from '../../src/shared/model-choice-contracts'
import { expect, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { ScreenCard } from './the-screens-card'
import type { ProviderCondition } from '../../src/shared/provider-limit'
import {
  type ApiKeyChanged,
  type ApiKeyCheck,
  type ApiKeyStatus,
  type AuthState,
  type RuntimeBridge,
  type ProviderCapabilityMap,
  type ProviderUsageReading,
} from '../../src/shared/runtime-ipc'
import { mount, type Mounted } from './harness'

/** One provider's card over a bridge whose doors a test answers, and what a person does on it. */

export const NOW = new Date(2026, 9, 3, 9, 0).getTime()

export const text = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

/** A promise the test answers when it chooses — a door held open. */
export function held<T>() {
  let answer!: (value: T) => void
  const promise = new Promise<T>((resolve) => (answer = resolve))
  return { promise, answer }
}

export const AVAILABLE = { state: 'available' } as const
export const NO_RENEWAL_MESSAGE = {
  state: 'absent',
  reason: 'Starting a conversation sends no message to renew its login.',
  checkedAgainst: 'the fake provider capabilities',
} as const
export const CAPS = {
  claude: {
    signIn: AVAILABLE,
    reprovisionAuth: AVAILABLE,
    loginRenewalMessage: AVAILABLE,
  },
  codex: {
    signIn: AVAILABLE,
    reprovisionAuth: AVAILABLE,
    loginRenewalMessage: NO_RENEWAL_MESSAGE,
  },
} as unknown as ProviderCapabilityMap

export const SIGNED_IN: Extract<AuthState, { state: 'usable' }> = {
  state: 'usable',
  account: 'someone@example.com',
  login: 'account',
  plan: 'max',
  expiresAt: null,
}
export const SIGNED_OUT: AuthState = {
  state: 'absent',
  reason: 'This profile has never been signed in.',
}
/** A sign-in that stopped working stays listed; one never made is not. */
export const STALE: AuthState = { state: 'stale', reason: 'This fictional sign-in expired.' }

export const NO_KEY: ApiKeyStatus = { provider: 'claude', set: false, setAt: null, inUse: false }
export const A_KEY: ApiKeyStatus = {
  provider: 'claude',
  set: true,
  setAt: NOW - 60_000,
  inUse: true,
}

const row = (id: string) => ({
  id,
  label: id,
  efforts: [],
  addedBy: 'the-provider' as const,
})
export const LIST: ModelList = {
  provider: 'claude',
  notAsked: null,
  standIn: null,
  models: [row('claude-opus-5-5[1m]'), row('claude-sonnet-5-5')],
  lastPicked: null,
  startsOn: null,
}

export interface Doors {
  checkProviderAuth?: RuntimeBridge['checkProviderAuth']
  apiKeyStatus?: () => Promise<ApiKeyStatus>
  setApiKey?: (input: { provider: string; key: string }) => Promise<ApiKeyChanged>
  removeApiKey?: () => Promise<ApiKeyChanged>
  checkApiKey?: () => Promise<ApiKeyCheck>
  reprovisionProviderAuth?: () => Promise<'replaced' | 'unchanged'>
}

/**
 * ⚑ **The card behind a host whose `loginMoved` and `limit` move** — the screen's own hand-down —
 * over a bridge whose doors count their calls.
 */
export function theCard(
  doors: Doors = {},
  over: {
    limit?: ProviderCondition | null
    list?: ModelList
    readings?: readonly ProviderUsageReading[]
    provider?: 'claude' | 'codex'
    capabilities?: ProviderCapabilityMap
  } = {},
) {
  const moved = ref(0)
  const limit = ref<ProviderCondition | null>(over.limit ?? null)
  const authChanged: string[] = []
  // ⚑ Each door typed once, so a test's own door and the default are one function type.
  const checkProviderAuth: NonNullable<Doors['checkProviderAuth']> =
    doors.checkProviderAuth ?? (async () => SIGNED_IN)
  const apiKeyStatus: NonNullable<Doors['apiKeyStatus']> =
    doors.apiKeyStatus ?? (async () => ({ ...NO_KEY }))
  const setApiKey: NonNullable<Doors['setApiKey']> = doors.setApiKey ?? (async () => ({ ...A_KEY }))
  const removeApiKey: NonNullable<Doors['removeApiKey']> =
    doors.removeApiKey ?? (async () => ({ ...NO_KEY }))
  const checkApiKey: NonNullable<Doors['checkApiKey']> =
    doors.checkApiKey ?? (async () => ({ ok: true }))
  const reprovisionProviderAuth: NonNullable<Doors['reprovisionProviderAuth']> =
    doors.reprovisionProviderAuth ?? (async () => 'replaced')
  const runtime = {
    providerConnections: async () => providerConnectionFixtures(),
    onProvidersChanged: () => () => {},
    reprovisionProviderHomes: vi.fn(async () => ({
      replaced: 0,
      pending: 0,
      skipped: 0,
      failed: 0,
      profiles: [],
    })),
    checkProviderAuth: vi.fn(checkProviderAuth),
    apiKeyStatus: vi.fn(apiKeyStatus),
    setApiKey: vi.fn(setApiKey),
    removeApiKey: vi.fn(removeApiKey),
    checkApiKey: vi.fn(checkApiKey),
    reprovisionProviderAuth: vi.fn(reprovisionProviderAuth),
    signInProvider: vi.fn(async () => ({ success: false, state: SIGNED_OUT, detail: null })),
    cancelProviderSignIn: vi.fn(async () => undefined),
  }
  ;(window as unknown as { api: unknown }).api = { runtime }
  const lists = createModelLists(
    () =>
      ({
        modelList: async () => over.list ?? { ...LIST, provider: over.provider ?? 'claude' },
        addHandAddedModel: async () => undefined,
        deleteHandAddedModel: async () => undefined,
      }) as never,
  )
  const Host = defineComponent({
    name: 'ProviderCardHost',
    setup() {
      return () =>
        h(ScreenCard, {
          provider: over.provider ?? 'claude',
          descriptor: providerDescriptor(over.provider ?? 'claude'),
          capabilities: over.capabilities ?? CAPS,
          limit: limit.value,
          limitsRead: true,
          clock: NOW,
          version: { version: '2.1.287' },
          readings: over.readings ?? [],
          resources: null,
          resourcesPaused: false,
          resourcesError: null,
          loginMoved: moved.value,
          lists,
          onAuthChanged: (profileId: string) => authChanged.push(profileId),
        })
    },
  })
  const m = mount(Host, {}, { width: 720, height: 1400 })
  return { m, runtime, moved, limit, authChanged }
}

export type Kind = 'Subscription' | 'API key'
export const rowOf = (m: Mounted, kind: Kind): HTMLElement | undefined =>
  m.all('connection-row').find((one) => text(one.querySelector('.meta')!).startsWith(kind))
/** A listed connection's standing, or the provider's limit where the page says it. */
export const standingShown = (m: Mounted, kind: Kind = 'Subscription'): string => {
  if (m.all('provider-at-limit').length) return 'At its limit'
  const row = rowOf(m, kind)
  return row ? text(row.querySelector('.standing')!) : 'nothing shown'
}
/** Opens a listed connection: only the open one's controls can be seen or focused. */
export async function open(m: Mounted, kind: Kind): Promise<void> {
  const row = rowOf(m, kind)
  expect(row, `no ${kind} connection is listed`).toBeDefined()
  row!.click()
  await nextTick()
}
/** The add sheet for a kind, from its first-run tile or the add menu. */
export async function add(m: Mounted, kind: 'api-key' | 'sign-in'): Promise<void> {
  if (!m.all(`connection-add-${kind}`).length) {
    m.q('connection-add').click()
    await nextTick()
  }
  m.q(`connection-add-${kind}`).click()
  await nextTick()
}
export const addKey = (m: Mounted) => add(m, 'api-key')
export const keyInput = (m: Mounted): HTMLInputElement =>
  m.q('provider-key-input') as HTMLInputElement
export const keyForm = (m: Mounted): HTMLFormElement => {
  const form = keyInput(m).closest('form')
  expect(form, 'the key field is in no form').not.toBeNull()
  return form!
}
export const saveButton = (m: Mounted): HTMLButtonElement =>
  m.q('connection-key-save') as HTMLButtonElement
export async function typeKey(m: Mounted, key: string): Promise<void> {
  const input = keyInput(m)
  input.value = key
  input.dispatchEvent(new Event('input'))
  await nextTick()
}
/** A key status that is set once a save lands and unset once it is removed. */
export function savedKey(start: ApiKeyStatus, changed: Partial<ApiKeyChanged> = {}) {
  let status = start
  return {
    apiKeyStatus: async () => status,
    setApiKey: async () => {
      status = A_KEY
      return { ...A_KEY, ...changed }
    },
    removeApiKey: async () => {
      status = NO_KEY
      return { ...NO_KEY, ...changed }
    },
  }
}

export function authReadings(
  signIn: AuthState,
  overview: AuthState,
  provider: 'claude' | 'codex' = 'claude',
): RuntimeBridge['checkProviderAuth'] {
  return async (input) =>
    input.connectionId === compatibilityConnectionId(provider, 'sign-in') ? signIn : overview
}
