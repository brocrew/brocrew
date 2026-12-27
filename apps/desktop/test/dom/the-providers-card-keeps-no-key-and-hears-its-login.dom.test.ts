import { providerConnectionFixtures } from '../../look/fixtures/providers'
import { createModelLists } from '../lib/provider-launch-fixture'
import { compatibilityConnectionId, providerDescriptor } from '@brobot2/shared'
import { settleDom as settled } from './settle-dom'
import type { ModelList } from '../../src/shared/model-choice-contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { ScreenCard } from './the-screens-card'

import { clockTimeFrom } from '../../src/shared/clock'
import type { ProviderCondition } from '../../src/shared/provider-limit'
import {
  DEFAULT_PROFILE_ID,
  type ApiKeyChanged,
  type ApiKeyCheck,
  type ApiKeyStatus,
  type AuthState,
  type RuntimeBridge,
  type ProviderCapabilityMap,
  type ProviderUsageReading,
} from '../../src/shared/runtime-ipc'
import { mount, unmountAll, visible, type Mounted } from './harness'

afterEach(unmountAll)

const NOW = new Date(2026, 9, 3, 9, 0).getTime()

const text = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

/** A promise the test answers when it chooses — a door held open. */
function held<T>() {
  let answer!: (value: T) => void
  const promise = new Promise<T>((resolve) => (answer = resolve))
  return { promise, answer }
}

const AVAILABLE = { state: 'available' } as const
const NO_RENEWAL_MESSAGE = {
  state: 'absent',
  reason: 'Starting a conversation sends no message to renew its login.',
  checkedAgainst: 'the fake provider capabilities',
} as const
const CAPS = {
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

const SIGNED_IN: AuthState = {
  state: 'usable',
  account: 'someone@example.com',
  login: 'account',
  plan: 'max',
  expiresAt: null,
}
const SIGNED_OUT: AuthState = { state: 'absent', reason: 'This profile has never been signed in.' }
/** A sign-in that stopped working stays listed; one never made is not. */
const STALE: AuthState = { state: 'stale', reason: 'This fictional sign-in expired.' }

const NO_KEY: ApiKeyStatus = { provider: 'claude', set: false, setAt: null, inUse: false }
const A_KEY: ApiKeyStatus = { provider: 'claude', set: true, setAt: NOW - 60_000, inUse: true }

const row = (id: string) => ({
  id,
  label: id,
  efforts: [],
  addedBy: 'the-provider' as const,
})
const LIST: ModelList = {
  provider: 'claude',
  notAsked: null,
  standIn: null,
  models: [row('claude-opus-5-5[1m]'), row('claude-sonnet-5-5')],
  lastPicked: null,
  startsOn: null,
}

interface Doors {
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
function theCard(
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

type Kind = 'Subscription' | 'API key'
const rowOf = (m: Mounted, kind: Kind): HTMLElement | undefined =>
  m.all('connection-row').find((one) => text(one.querySelector('.meta')!).startsWith(kind))
/** A listed connection's standing, or the provider's limit where the page says it. */
const standingShown = (m: Mounted, kind: Kind = 'Subscription'): string => {
  if (m.all('provider-at-limit').length) return 'At its limit'
  const row = rowOf(m, kind)
  return row ? text(row.querySelector('.standing')!) : 'nothing shown'
}
/** Opens a listed connection: only the open one's controls can be seen or focused. */
async function open(m: Mounted, kind: Kind): Promise<void> {
  const row = rowOf(m, kind)
  expect(row, `no ${kind} connection is listed`).toBeDefined()
  row!.click()
  await nextTick()
}
/** The add sheet for a kind, from its first-run tile or the add menu. */
async function add(m: Mounted, kind: 'api-key' | 'sign-in'): Promise<void> {
  if (!m.all(`connection-add-${kind}`).length) {
    m.q('connection-add').click()
    await nextTick()
  }
  m.q(`connection-add-${kind}`).click()
  await nextTick()
}
const addKey = (m: Mounted) => add(m, 'api-key')
const keyInput = (m: Mounted): HTMLInputElement => m.q('provider-key-input') as HTMLInputElement
const keyForm = (m: Mounted): HTMLFormElement => {
  const form = keyInput(m).closest('form')
  expect(form, 'the key field is in no form').not.toBeNull()
  return form!
}
const saveButton = (m: Mounted): HTMLButtonElement =>
  m.q('connection-key-save') as HTMLButtonElement
async function typeKey(m: Mounted, key: string): Promise<void> {
  const input = keyInput(m)
  input.value = key
  input.dispatchEvent(new Event('input'))
  await nextTick()
}
/** A key status that is set once a save lands and unset once it is removed. */
function savedKey(start: ApiKeyStatus, changed: Partial<ApiKeyChanged> = {}) {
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

function authReadings(
  signIn: AuthState,
  overview: AuthState,
  provider: 'claude' | 'codex' = 'claude',
): RuntimeBridge['checkProviderAuth'] {
  return async (input) =>
    input.connectionId === compatibilityConnectionId(provider, 'sign-in') ? signIn : overview
}

/* ================================================================ §1 · the key field */

describe('§1 · 25cca325 · the API key field — a refused key stays in its field to retry, and nowhere else', () => {
  const FAKE = 'sk-ant-fake not a key'

  it('🔴 a refused key: the field keeps what was typed, the host says why, and no key is set', async () => {
    const door = held<ApiKeyChanged>()
    const { m, runtime } = theCard({ setApiKey: () => door.promise })
    await settled()
    await addKey(m)
    expect(m.all('provider-key-none')).toHaveLength(0)
    expect(keyInput(m).placeholder).toBe('Paste your Claude API key')

    await typeKey(m, `  ${FAKE}  `)
    saveButton(m).click()
    await nextTick()
    // While the key is out, the field takes nothing.
    expect(keyInput(m).disabled).toBe(true)
    expect(runtime.setApiKey).toHaveBeenCalledTimes(1)
    expect(runtime.setApiKey).toHaveBeenCalledWith({ provider: 'claude', key: FAKE })

    door.answer({ ...NO_KEY, refused: 'An API key has no spaces or line breaks.' })
    await settled()
    const said = m.q('connection-key-said')
    expect(text(said)).toBe("Couldn't save the key. Try again.")
    expect(
      m.host.querySelector('[data-cy="connection-key-sheet"] [data-cy="error-details-text"]')
        ?.textContent,
    ).toBe('The key wasn’t saved. An API key has no spaces or line breaks.')
    expect(said.classList.contains('warn')).toBe(true)
    expect(m.all('provider-key-none')).toHaveLength(0)
    expect(keyInput(m).placeholder).toContain('API key')
    expect(m.all('provider-key-set')).toHaveLength(0)
    expect(keyInput(m).disabled).toBe(false)
    // 🔒 The key is in its field to try again, and not in the text or an attribute.
    expect(m.host.innerHTML).not.toContain('sk-ant-fake')
    expect(keyInput(m).value).toBe(`  ${FAKE}  `)
  })

  it('⚑ the control: an accepted key — "Key saved", a key is set for its explicit connection, and still nowhere on the page', async () => {
    const { m, runtime } = theCard(savedKey(NO_KEY))
    await settled()
    await addKey(m)
    await typeKey(m, FAKE)
    saveButton(m).click()
    await settled()
    expect(runtime.setApiKey).toHaveBeenCalledTimes(1)
    expect(text(m.q('provider-key-said'))).toBe('Key saved for this API-key connection.')
    expect(m.q('provider-key-said').classList.contains('warn')).toBe(false)
    expect(m.host.querySelector('[data-cy=provider-key-input]')).toBeNull()
    expect(text(rowOf(m, 'API key')!.querySelector('.meta')!)).toContain('API key · saved')
    expect(m.all('provider-key-in-use')).toHaveLength(0)
    expect(m.host.innerHTML).not.toContain('sk-ant-fake')
  })

  it('⚑ the host’s own notice, when it has one, is what the card says', async () => {
    const notice = 'Saved. Codex profiles that are running pick it up at their next start.'
    const { m } = theCard(savedKey(NO_KEY, { notice }))
    await settled()
    await addKey(m)
    await typeKey(m, FAKE)
    saveButton(m).click()
    await settled()
    expect(text(m.q('provider-key-said'))).toBe('Key saved for this API-key connection.')
    expect(
      m.host.querySelector('[data-cy="provider-key"] [data-cy="error-details-text"]')?.textContent,
    ).toBe(notice)
  })

  it('⛔ a blank key is not sent', async () => {
    const { m, runtime } = theCard()
    await settled()
    await addKey(m)
    await typeKey(m, '   ')
    expect(saveButton(m).disabled).toBe(true)
    // ⚑ Even submitted by the form itself (Enter in the field), nothing reaches the host.
    keyForm(m).requestSubmit()
    await settled()
    expect(runtime.setApiKey).not.toHaveBeenCalled()
    expect(m.all('provider-key-said')).toHaveLength(0)
  })

  it('⚑ a key that cannot be read by this Mac is said as a warning, not as in use', async () => {
    const { m } = theCard({ apiKeyStatus: async () => ({ ...A_KEY, inUse: false }) })
    await settled()
    const line = m.q('provider-key-in-use')
    expect(text(line)).toBe(
      "Saved key can't be read. Save it again or choose a sign-in connection for a new conversation.",
    )
    expect(line.classList.contains('warn')).toBe(true)
  })

  it('🔴 Check key says it is checking while it is out, then the host’s reason', async () => {
    const door = held<ApiKeyCheck>()
    const { m, runtime } = theCard({
      apiKeyStatus: async () => ({ ...A_KEY }),
      checkApiKey: () => door.promise,
    })
    await settled()
    await open(m, 'API key')
    const button = m.q('provider-key-check') as HTMLButtonElement
    expect(text(button)).toBe('Check again')
    button.click()
    await nextTick()
    expect(text(button)).toBe('Checking…')
    expect(button.disabled).toBe(true)
    // ⛔ One request at a time: Remove waits too.
    expect((m.q('provider-key-remove') as HTMLButtonElement).disabled).toBe(true)
    door.answer({ ok: false, reason: 'Anthropic did not accept this key.' })
    await settled()
    expect(runtime.checkApiKey).toHaveBeenCalledTimes(1)
    expect(text(button)).toBe('Check again')
    expect(text(m.q('provider-key-said'))).toBe('Key check failed. Try again.')
    expect(
      m.host.querySelector('[data-cy="provider-key"] [data-cy="error-details-text"]')?.textContent,
    ).toBe('Anthropic did not accept this key.')
    expect(m.q('provider-key-said').classList.contains('warn')).toBe(true)
  })

  it('says to replace a key the provider refused, where another try cannot help', async () => {
    const reason = 'Anthropic did not accept this key.'
    const { m } = theCard({
      apiKeyStatus: async () => ({ ...A_KEY }),
      checkApiKey: async () => ({ ok: false, rejected: true, reason }),
    })
    await settled()
    await open(m, 'API key')
    m.q('provider-key-check').click()
    await settled()
    expect(text(m.q('provider-key-said'))).toBe('Key refused. Replace it.')
    expect(m.host.querySelector('[data-cy="provider-key"]')?.textContent).toContain(reason)
  })

  it('says once that a checked key cannot pay, and not to try again', async () => {
    let unpaid = false
    const { m } = theCard({
      apiKeyStatus: async () => ({
        ...A_KEY,
        ...(unpaid ? { refusedForBilling: { at: NOW, aLoginRunsWithoutIt: false } } : {}),
      }),
      checkApiKey: async () => {
        unpaid = true
        return { ok: false, cannotPay: true, reason: 'Fictional words from the provider.' }
      },
    })
    await settled()
    await open(m, 'API key')
    m.q('provider-key-check').click()
    await settled()
    expect(text(m.q('provider-key-refused'))).toBe('Key refused. Add credit or replace it.')
    expect(m.all('provider-key-said')).toHaveLength(0)
  })

  it('⚑ Remove: the key connection needs a key, and the field is offered again', async () => {
    const { m, runtime } = theCard(savedKey(A_KEY))
    await settled()
    await open(m, 'API key')
    m.q('provider-key-remove').click()
    await settled()
    expect(runtime.removeApiKey).toHaveBeenCalledWith({ provider: 'claude' })
    // The removed key's row leaves the list.
    expect(rowOf(m, 'API key')).toBeUndefined()
    expect(m.all('provider-key-none')).toHaveLength(0)
    await addKey(m)
    expect(keyInput(m).placeholder).toContain('API key')
  })
})

/* ================================================================ §2 · sign-in controls are independent of a saved key */

describe('§2 · 25cca325 · a saved key does not suppress sign-in controls', () => {
  it('a saved key does not hide an available sign-in', async () => {
    const { m, runtime } = theCard({
      checkProviderAuth: async () => STALE,
      apiKeyStatus: async () => ({ ...A_KEY }),
    })
    await settled()
    expect(m.all('sign-in-panel')).toHaveLength(1)
    expect(m.all('sign-in-start')).toHaveLength(1)
    expect(m.all('sign-in-reprovision')).toHaveLength(1)
    expect(m.all('sign-in-unavailable')).toHaveLength(0)
    expect(runtime.removeApiKey).not.toHaveBeenCalled()
    expect(runtime.setApiKey).not.toHaveBeenCalled()
  })

  it('an unusable saved key does not hide an available sign-in', async () => {
    const { m, runtime } = theCard({
      checkProviderAuth: async () => STALE,
      apiKeyStatus: async () => ({ ...A_KEY, inUse: false }),
    })
    await settled()
    expect(m.all('sign-in-start')).toHaveLength(1)
    expect(m.all('sign-in-reprovision')).toHaveLength(1)
    expect(m.all('sign-in-unavailable')).toHaveLength(0)
    expect(runtime.removeApiKey).not.toHaveBeenCalled()
    expect(runtime.setApiKey).not.toHaveBeenCalled()
  })

  it('⚑ the control: no key saved — Sign in and Copy are both offered, and the field is pointed at', async () => {
    const { m } = theCard({ checkProviderAuth: async () => SIGNED_OUT })
    await settled()
    // A sign-in never made isn't listed: both are offered in the sheet that adds it.
    await add(m, 'sign-in')
    expect(m.all('provider-key-none')).toHaveLength(0)
    expect(m.all('setup-sign-in')).toHaveLength(1)
    expect(m.all('sign-in-reprovision')).toHaveLength(1)
    expect(m.all('sign-in-unavailable')).toHaveLength(0)
    expect(m.all('setup-use-key')).toHaveLength(1)
    // ⚑ The panel offers no "Open Providers" here: this IS that screen (2caad6d2).
    expect(m.all('sign-in-open-providers')).toHaveLength(0)
  })
})

/* ================================================================ §3 · a notice mid-gesture */

describe('§3 · 25cca325 · a login notice that lands while a copy is out is not lost', () => {
  const asked = {
    provider: 'claude',
    profileId: DEFAULT_PROFILE_ID,
    connectionId: compatibilityConnectionId('claude', 'sign-in'),
  }
  it('🔴 the check the notice asked for runs once the copy settles, and the card turns Ready', async () => {
    let reading: AuthState = STALE
    const copy = held<'replaced' | 'unchanged'>()
    const { m, runtime, moved, authChanged } = theCard({
      checkProviderAuth: async () => reading,
      reprovisionProviderAuth: () => copy.promise,
    })
    await settled()
    expect(runtime.checkProviderAuth.mock.calls).toEqual([[asked]])
    expect(standingShown(m)).toBe('Needs sign-in')

    m.q('sign-in-reprovision').click()
    await settled()
    expect(runtime.reprovisionProviderAuth).toHaveBeenCalledWith({
      provider: 'claude',
      profileId: DEFAULT_PROFILE_ID,
      connectionId: compatibilityConnectionId('claude', 'sign-in'),
    })
    // ⚑ The host says "login" before its answer to the copy arrives.
    reading = SIGNED_IN
    moved.value += 1
    await settled()
    // The screen reads the login and the key again at once; the card's own check waits for the copy…
    expect(runtime.checkProviderAuth.mock.calls).toEqual([[asked], [asked]])
    expect(runtime.apiKeyStatus).toHaveBeenCalledTimes(2)

    copy.answer('replaced')
    await settled()
    // 🔴 …and is kept for when it settles: asked once more, and the card is Ready by itself.
    expect(runtime.checkProviderAuth.mock.calls).toEqual([[asked], [asked], [asked]])
    expect(standingShown(m)).toBe('Ready')
    // The person's own login, named by its tool: BroBot made no sign-in.
    expect(text(rowOf(m, 'Subscription')!.querySelector('.meta')!)).toBe('Subscription · Max plan')
    // The account is named among the open connection's facts.
    expect(text(m.q('provider-connection'))).toContain('someone@example.com')
    expect(text(m.q('provider-auth-notice'))).toBe('Sign-in copied.')
    expect(m.q('provider-auth-notice').nextElementSibling?.textContent).toContain(
      'Copied your machine sign-in into this profile.',
    )
    expect(authChanged).toEqual([DEFAULT_PROFILE_ID])
  })

  it('⚑ the control: a copy with no notice asks nothing by itself — the notice is what asks', async () => {
    const reading = STALE
    const { m, runtime, authChanged } = theCard({
      checkProviderAuth: async () => reading,
      reprovisionProviderAuth: async () => 'replaced',
    })
    await settled()
    m.q('sign-in-reprovision').click()
    await settled()
    expect(runtime.reprovisionProviderAuth).toHaveBeenCalledTimes(1)
    expect(runtime.checkProviderAuth.mock.calls).toEqual([[asked]])
    expect(standingShown(m)).toBe('Needs sign-in')
    expect(authChanged).toEqual([DEFAULT_PROFILE_ID])
  })

  it('⚑ a notice with no gesture out is asked about at once', async () => {
    const { runtime, moved } = theCard()
    await settled()
    expect(runtime.checkProviderAuth.mock.calls).toEqual([[asked]])
    moved.value += 1
    await settled()
    expect(runtime.checkProviderAuth.mock.calls).toEqual([[asked], [asked]])
  })
})

/* ================================================================ §4 · at its limit */

const stopped = (
  standing: ProviderCondition['standing'],
  resetsAt: number | null,
): ProviderCondition => ({
  key: 'claude',
  provider: 'claude',
  standing,
  says: '',
  said: ['claude is rate-limited (five_hour); resets 2026-10-03T15:50:00.000Z'],
  meaning: [{ word: '5-hour', used: null, untimed: false }],
  resetsAt,
  recordedAt: NOW,
})

describe('§4 · b975fa15 · a stopped provider says so at the top of its card', () => {
  it('🔴 a stopped wall: "At its limit until …" under the name, announced, and the badge says At its limit', async () => {
    const reset = NOW + 2 * 60 * 60 * 1000
    const { m } = theCard({}, { limit: stopped('stopped', reset) })
    await settled()
    const heading = m.q('provider-at-limit')
    expect(text(heading)).toBe(`At its limit until ${clockTimeFrom(reset, NOW)}`)
    expect(heading.getAttribute('role')).toBe('status')
    expect(heading.getAttribute('title')).toContain('claude is rate-limited (five_hour)')
    expect(standingShown(m)).toBe('At its limit')
  })

  it('⚑ the control: a wall about to stop, or none — no heading, and Ready', async () => {
    const { m, limit } = theCard({}, { limit: stopped('about-to-stop', NOW + 3_600_000) })
    await settled()
    expect(m.all('provider-at-limit')).toHaveLength(0)
    expect(standingShown(m)).toBe('Ready')
    // ⚑ …and the wall lifting takes the heading with it.
    limit.value = stopped('stopped', NOW + 3_600_000)
    await settled()
    expect(m.all('provider-at-limit')).toHaveLength(1)
    limit.value = null
    await settled()
    expect(m.all('provider-at-limit')).toHaveLength(0)
    expect(standingShown(m)).toBe('Ready')
  })
})

describe('a check that finds the saved key unusable', () => {
  it('a refused check shows recovery words and refreshes the unreadable status', async () => {
    const reason =
      'BroBot can’t read its saved key. macOS may be waiting for permission. Save it again in Providers.'
    let status: ApiKeyStatus = { ...A_KEY }
    const { m } = theCard({
      apiKeyStatus: async () => status,
      checkApiKey: async () => {
        status = { ...A_KEY, inUse: false, readState: 'unreadable', unreadableReason: reason }
        return { ok: false, reason }
      },
    })
    await settled()
    await open(m, 'API key')
    ;(m.q('provider-key-check') as HTMLButtonElement).click()
    await settled()
    expect(text(m.q('provider-key-in-use'))).toBe(reason)
    expect(m.q('provider-key-in-use').classList.contains('warn')).toBe(true)
    ;(m.q('provider-key-replace') as HTMLButtonElement).click()
    await settled()
    expect(visible(m.q('provider-key-input'))).toBe(true)
  })
})

describe('a saved key this computer can’t read: the card says one true thing', () => {
  const REASON =
    'BroBot can’t read its saved key. macOS may be waiting for permission. Save it again in Providers.'
  const ON_THE_KEY: AuthState = { state: 'usable', login: 'api-key', expiresAt: null }

  for (const provider of ['claude', 'codex'] as const) {
    it(`🔴 ${provider}: no Ready, no "runs on the saved key", and the recovery message with its two ways out`, async () => {
      const { m } = theCard(
        {
          checkProviderAuth: authReadings(SIGNED_OUT, ON_THE_KEY, provider),
          apiKeyStatus: async () => ({
            ...A_KEY,
            provider,
            inUse: false,
            readState: 'unreadable',
            unreadableReason: REASON,
          }),
        },
        { provider },
      )
      await settled()
      expect(standingShown(m, 'API key')).toBe('API key needs attention')
      expect(m.all('provider-account')).toHaveLength(0)
      expect(text(m.host)).not.toContain('Runs on the saved API key')
      expect(text(m.q('provider-key-in-use'))).toBe(REASON)
      expect(visible(m.q('provider-key-replace'))).toBe(true)
      expect(visible(m.q('provider-key-remove'))).toBe(true)
    })

    it(`⚑ ${provider}, the controls: a key it can read is Ready on the key, and no key is Ready on the login`, async () => {
      const onTheKey = theCard(
        {
          checkProviderAuth: authReadings(SIGNED_IN, ON_THE_KEY, provider),
          apiKeyStatus: async () => ({ ...A_KEY, provider }),
        },
        { provider },
      )
      await settled()
      expect(standingShown(onTheKey.m, 'API key')).toBe('Ready')
      expect(onTheKey.m.host.textContent).toContain('someone@example.com')
      expect(onTheKey.m.all('provider-key-in-use')).toHaveLength(0)
      expect(onTheKey.m.host.textContent).toContain('Subscription · Max plan')
      expect(onTheKey.m.host.textContent).toContain('API key · saved')
      unmountAll()

      const noKey = theCard({ apiKeyStatus: async () => ({ ...NO_KEY, provider }) }, { provider })
      await settled()
      expect(standingShown(noKey.m)).toBe('Ready')
      expect(noKey.m.host.textContent).toContain('someone@example.com')
      expect(noKey.m.host.textContent).toContain('Subscription · Max plan')
    })
  }
})

/* ================================================================ §5 · the list's spelling */

describe('§5 · 5d5a991a · the card says what new conversations start on in the list’s spelling', () => {
  it('🔴 a last pick stored in another letter case is shown as the list spells it', async () => {
    const { m } = theCard(
      {},
      { list: { ...LIST, lastPicked: { model: 'claude-opus-5-5[1M]', effort: 'high' } } },
    )
    await settled()
    m.q('provider-models-all').click()
    await settled()
    const line = text(m.q('provider-starts-on'))
    expect(line).toContain('Last pick · claude-opus-5-5[1m] · high')
    expect(line).not.toContain('[1M]')
  })

  it('says nothing over or under the models before a pick was made, and leaves no gap', async () => {
    const { m } = theCard({}, { list: { ...LIST, lastPicked: null } })
    await settled()
    const apart = (part: HTMLElement) =>
      part.querySelector('[data-cy="provider-model-rows"]')!.getBoundingClientRect().top -
      part.querySelector('.models-heading')!.getBoundingClientRect().bottom
    expect(apart(m.q('provider-models'))).toBeLessThanOrEqual(8)
    m.q('provider-models-all').click()
    await settled()
    const parts = m.all('provider-models')
    expect(parts).toHaveLength(2)
    for (const part of parts) {
      expect(part.querySelectorAll('[data-cy="provider-model-row"]').length).toBeGreaterThan(0)
      expect(part.querySelector('[data-cy="provider-starts-on"]')).toBeNull()
      expect(apart(part)).toBeLessThanOrEqual(8)
    }
    expect(m.host.textContent).not.toContain('Choose a connection')
  })

  it('⚑ the control: a model the list does not hold is shown as it was picked', async () => {
    const { m } = theCard(
      {},
      { list: { ...LIST, lastPicked: { model: 'Claude-Haiku-9', effort: null } } },
    )
    await settled()
    m.q('provider-models-all').click()
    await settled()
    expect(text(m.q('provider-starts-on'))).toContain('Last pick · Claude-Haiku-9')
  })
})

describe('§5 · a saved key whose account can’t pay is not ready', () => {
  const ON_THE_KEY = { ...SIGNED_IN, login: 'api-key' as const, loginBehindTheKey: true }
  const REFUSED_AT = NOW - 30_000
  const refused = (aLoginRunsWithoutIt: boolean): ApiKeyStatus => ({
    ...A_KEY,
    refusedForBilling: { at: REFUSED_AT, aLoginRunsWithoutIt },
  })

  it('🔴 Not ready, and the key’s line says why and the ways out, the login among them where there is one', async () => {
    const { m } = theCard({
      checkProviderAuth: authReadings(SIGNED_IN, ON_THE_KEY),
      apiKeyStatus: async () => refused(true),
    })
    await settled()
    expect(standingShown(m, 'API key')).toBe('API key needs attention')
    const line = text(m.q('provider-key-refused'))
    expect(line).toBe(
      'Key refused. Add credit or replace it. Or choose a sign-in connection for a new conversation.',
    )
    expect(m.q('provider-key-replace').hasAttribute('disabled')).toBe(false)
    expect(m.q('provider-key-check').hasAttribute('disabled')).toBe(false)
  })

  it('🔴 where no login runs without the key, removing it is not offered', async () => {
    const { m } = theCard({
      checkProviderAuth: authReadings(SIGNED_OUT, ON_THE_KEY),
      apiKeyStatus: async () => refused(false),
    })
    await settled()
    const line = text(m.q('provider-key-refused'))
    expect(line).toBe('Key refused. Add credit or replace it.')
    expect(line).not.toContain('remove it')
  })

  it.each([false, undefined])(
    'a refused key never promises a sign-in when its presence is %s',
    async (behind) => {
      const { m } = theCard({
        checkProviderAuth: authReadings(SIGNED_OUT, { ...ON_THE_KEY, loginBehindTheKey: behind }),
        apiKeyStatus: async () => refused(true),
      })
      await settled()
      expect(text(m.q('provider-key-refused'))).not.toContain(
        'choose a sign-in connection for a new conversation',
      )
    },
  )

  it('⚑ control: a key nothing refused is Ready, with no such line', async () => {
    const { m } = theCard({
      checkProviderAuth: authReadings(SIGNED_IN, ON_THE_KEY),
      apiKeyStatus: async () => ({ ...A_KEY }),
    })
    await settled()
    expect(standingShown(m, 'API key')).toBe('Ready')
    expect(m.host.querySelector('[data-cy="provider-key-refused"]')).toBeNull()
  })

  it('🔴 the check says before it is pressed that it sends one short message, and after, that the account paid', async () => {
    const { m } = theCard({
      apiKeyStatus: async () => ({ ...A_KEY, aCheckSpendsAToken: true }),
      checkApiKey: async () => ({ ok: true, answeredARequest: true }),
    })
    await settled()
    await open(m, 'API key')
    expect(text(m.q('provider-key-check-sends'))).toBe(
      'Checking sends Claude “Hi”, which costs a tiny amount.',
    )
    expect(visible(m.q('provider-key-check-sends'))).toBe(true)
    const button = m.q('provider-key-check') as HTMLButtonElement
    // Said in a line a person sees, not in a tooltip.
    expect(button.title).toBe('')
    button.click()
    await settled()
    expect(text(m.q('provider-key-said'))).toBe('Key works.')
  })
})

describe('what the app sends to a provider is said where a person sees it', () => {
  it('a Codex key check says it only asks for the model list', async () => {
    const { m } = theCard(
      { apiKeyStatus: async () => ({ ...A_KEY, provider: 'codex' }) },
      { provider: 'codex' },
    )
    await settled()
    expect(text(m.q('provider-key-check-sends'))).toBe('Free check.')
  })

  it('a usable Claude login offers its actions without a renewal paragraph', async () => {
    const { m } = theCard()
    await settled()
    expect(m.all('provider-login-renewal')).toHaveLength(0)
    expect(m.all('provider-connection')).toHaveLength(1)
  })

  it.each([
    ['claude', false],
    ['codex', true],
  ] as const)(
    'the %s renewal capability adds no explanatory paragraph',
    async (provider, renews) => {
      const capabilities = {
        ...CAPS,
        [provider]: {
          ...CAPS[provider],
          loginRenewalMessage: renews ? AVAILABLE : NO_RENEWAL_MESSAGE,
        },
      }
      const { m } = theCard(
        { apiKeyStatus: async () => ({ ...NO_KEY, provider }) },
        { provider, capabilities },
      )
      await settled()
      const line = m.host.querySelector('[data-cy="provider-login-renewal"]')
      expect(line).toBeNull()
    },
  )

  it('a saved key and an incapable provider both omit the renewal paragraph', async () => {
    const keyed = theCard({ apiKeyStatus: async () => ({ ...A_KEY }) })
    await settled()
    expect(keyed.m.all('provider-login-renewal')).toHaveLength(0)
    expect(keyed.m.host.textContent).toContain('API key · saved')
    const codex = theCard(
      { apiKeyStatus: async () => ({ ...NO_KEY, provider: 'codex' }) },
      { provider: 'codex' },
    )
    await settled()
    expect(codex.m.host.querySelector('[data-cy="provider-login-renewal"]')).toBeNull()
  })
})

describe('Codex sign-in without a manual bulk action', () => {
  it('keeps the current login and API-key controls without a bulk sign-in button or results', async () => {
    const { m } = theCard({}, { provider: 'codex' })
    await settled()
    expect(m.q('provider-status').textContent).toContain('Check again')
    m.q('connection-add').click()
    await nextTick()
    expect(m.all('connection-add-api-key')).toHaveLength(1)
    expect(m.all('copy-all-sign-ins')).toHaveLength(0)
    expect(text(m.host)).not.toContain('Copies this Mac’s sign-in for every agent')
    expect(text(m.host)).not.toContain('switched now')
  })

  it('does not sample bulk-copy results on mount or after a login notice', async () => {
    const { runtime, moved } = theCard({}, { provider: 'codex' })
    await settled()
    moved.value++
    await settled()
    expect(runtime.checkProviderAuth).toHaveBeenCalled()
    expect(runtime.reprovisionProviderHomes).not.toHaveBeenCalled()
  })

  it('keeps individual Codex sign-in and machine-copy controls', async () => {
    const { m, runtime } = theCard(
      { checkProviderAuth: async () => SIGNED_OUT },
      { provider: 'codex' },
    )
    await settled()
    await add(m, 'sign-in')
    expect(m.all('setup-sign-in')).toHaveLength(1)
    expect(m.all('sign-in-reprovision')).toHaveLength(1)
    m.q('sign-in-reprovision').click()
    await settled()
    expect(runtime.reprovisionProviderAuth).toHaveBeenCalledExactlyOnceWith({
      provider: 'codex',
      profileId: DEFAULT_PROFILE_ID,
      connectionId: compatibilityConnectionId('codex', 'sign-in'),
    })
    expect(m.all('copy-all-sign-ins')).toHaveLength(0)
    expect(runtime.reprovisionProviderHomes).not.toHaveBeenCalled()
  })

  it('does not offer a bulk action for a provider without profile sign-ins', async () => {
    const { m, runtime, authChanged } = theCard()
    await settled()
    expect(m.all('copy-all-sign-ins')).toHaveLength(0)
    expect(m.host.textContent).not.toContain('switched now')
    expect(m.host.textContent).not.toContain('will switch when')
    expect(runtime.reprovisionProviderHomes).not.toHaveBeenCalled()
    expect(authChanged).toEqual([])
  })
})
