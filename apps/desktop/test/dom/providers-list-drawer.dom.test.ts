import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settleTicks } from '../helpers/test-timing'
import { defineComponent, h, nextTick, provide, ref } from 'vue'
import { userEvent } from 'vitest/browser'
import {
  compatibilityConnectionId,
  PROVIDER_DESCRIPTORS,
  type ProviderConnection,
  type ProviderDescriptor,
} from '@brobot2/shared'
import ProvidersScreen from '../../src/renderer/src/components/ProvidersScreen.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { desktopProviderApi } from '../../src/renderer/src/client-provider/window'
import OverlayHost, { provideOverlayLayer } from '../../src/renderer/src/components/OverlayHost.vue'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import type { Provider, ProviderSignInResult } from '../../src/shared/runtime-ipc'
import { providersBridge, providerConnectionFixtures } from '../../look/fixtures/providers'
import { mount, unmountAll, type Mounted } from './harness'

const CLAUDE_SIGN_IN = {
  provider: 'claude',
  profileId: DEFAULT_PROFILE_ID,
  connectionId: compatibilityConnectionId('claude', 'sign-in'),
}

const NOW = Date.now()
const settle = (): Promise<void> =>
  settleTicks(nextTick, { rounds: 5, timerMs: 0, tickFirst: true })
beforeEach(() => {
  localStorage.clear()
  localStorage.removeItem('brobot2.debugMode')
  providersBridge()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
})
afterEach(() => {
  unmountAll()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'api')
})
const screen = (extra: Record<string, unknown> = {}, width = 1180) =>
  mount(
    ProvidersScreen,
    { capabilities: null, warnings: { walls: [], unread: false }, clock: NOW, ...extra },
    { width, height: 900 },
  )
/** The screen over a client whose catalogue lists these providers. */
const listing = (providers: readonly ProviderDescriptor[]) => {
  const client = Object.create(desktopProviderApi, {
    providerCatalogue: { value: async () => providers },
  })
  return mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, client)
        return () =>
          h(ProvidersScreen, {
            capabilities: null,
            warnings: { walls: [], unread: false },
            clock: NOW,
          })
      },
    }),
    {},
    { width: 1180, height: 900 },
  )
}
const card = (m: Mounted, provider: string) => {
  const found = m.host.querySelector<HTMLElement>(
    `[data-cy="provider-card"][data-provider="${provider}"]`,
  )
  expect(found, 'a provider gets a card').not.toBeNull()
  return found!
}
const details = (m: Mounted, provider: string) =>
  card(m, provider).querySelector<HTMLButtonElement>('[data-cy="provider-details"]')!
const ids = (m: Mounted) => m.all('provider-card').map((item) => item.getAttribute('data-provider'))

function fableConnectionFixtures(): ProviderConnection[] {
  return providerConnectionFixtures()
    .filter((row) => row.provider === 'claude')
    .map((row) => ({
      ...row,
      id: `fable:${row.authMethod}`,
      provider: 'fable' as Provider,
    }))
}

describe('the Providers page holds each provider’s controls on its own card', () => {
  it('draws no heading or page icon of its own: the Settings page owns the one heading', async () => {
    const m = screen()
    await settle()
    expect(m.host.querySelector('h1')).toBeNull()
    expect(m.host.querySelector('.page-icon')).toBeNull()
  })
  it('one Escape closes only the top dialog when a setup route arrives over another modal', async () => {
    const fixture = defineComponent({
      setup(_props, { expose }) {
        const layer = ref<HTMLElement | null>(null)
        const setup = ref<Provider | null>(null)
        const other = ref(true)
        provideOverlayLayer(layer)
        expose({
          route: () => {
            setup.value = 'codex'
          },
        })
        return () =>
          h('div', { style: 'display:flex;width:100%;height:100%' }, [
            h(ProvidersScreen, {
              setupProvider: setup.value,
              capabilities: null,
              warnings: null,
              clock: NOW,
            }),
            h('div', { ref: layer }),
            other.value
              ? h(
                  OverlayHost,
                  {
                    label: 'Other dialog',
                    onClose: () => {
                      other.value = false
                    },
                  },
                  () => h('button', 'Close other'),
                )
              : null,
          ])
      },
    })
    const m = mount(fixture, {}, { width: 1180, height: 900 })
    await settle()
    ;(m.vm['route'] as () => void)()
    await settle()
    expect(m.host.querySelectorAll('[role="dialog"]')).toHaveLength(2)
    await userEvent.keyboard('{Escape}')
    await settle()
    const remaining = m.host.querySelectorAll('[role="dialog"]')
    expect(remaining).toHaveLength(1)
    expect(remaining[0]?.contains(document.activeElement)).toBe(true)
    await userEvent.keyboard('{Escape}')
    await settle()
    expect(m.host.querySelectorAll('[role="dialog"]')).toHaveLength(0)
  })
  it('draws a card per descriptor with its running count', async () => {
    const m = screen()
    await settle()
    expect(m.all('provider-card')).toHaveLength(PROVIDER_DESCRIPTORS.length)
    expect(card(m, 'claude').textContent).toContain('3 agents · ')
    expect(card(m, 'codex').textContent).toContain('1 agent · ')
  })

  it('adds a made-up descriptor card and letter mark without another UI branch', async () => {
    const check = window.api.runtime.checkProviderAuth
    window.api.runtime.checkProviderAuth = async (asked) =>
      (asked.provider as string) === 'fable'
        ? { state: 'absent', reason: 'No fictional sign-in.', why: 'no-login' }
        : check(asked)
    const cedar = {
      ...PROVIDER_DESCRIPTORS[0],
      id: 'fable',
      displayName: 'Fable',
      debugOnly: false,
    }
    // A provider's name comes from the Client API's catalogue, so this window's catalogue lists the
    // made-up one too.
    const client = Object.create(desktopProviderApi, {
      providerCatalogue: { value: async () => [...PROVIDER_DESCRIPTORS, cedar] },
    })
    const listed = defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, client)
        return () =>
          h(ProvidersScreen, {
            capabilities: null,
            warnings: { walls: [], unread: false },
            clock: NOW,
          })
      },
    })
    const m = mount(listed, {}, { width: 1180, height: 900 })
    await settle()
    expect(ids(m)).toEqual([...PROVIDER_DESCRIPTORS.map(({ id }) => id), 'fable'])
    expect(card(m, 'fable').textContent).toContain('Fable')
    expect(card(m, 'fable').querySelector('[data-provider-mark="fable"]')?.textContent).toContain(
      'F',
    )
    details(m, 'fable').click()
    await settle()
    expect(m.q('provider-details-sheet').textContent).toContain('Fable')
    expect(m.q('kept-rules-provider').getAttribute('data-provider')).toBe('fable')
    expect(m.q('kept-rules-provider').querySelector('h3')?.textContent).toBe('Fable')
    expect(m.q('kept-rules-none').textContent).toContain('None kept.')
  })
  it('puts a debug-only descriptor last only while Debug mode is on', async () => {
    const check = window.api.runtime.checkProviderAuth
    window.api.runtime.checkProviderAuth = async (asked) =>
      (asked.provider as string) === 'lumen'
        ? { state: 'absent', reason: 'No fictional sign-in.', why: 'no-login' }
        : check(asked)
    const experiment = {
      ...PROVIDER_DESCRIPTORS[0],
      id: 'lumen',
      displayName: 'Lumen',
      debugOnly: true,
    }
    const providers = [experiment, ...PROVIDER_DESCRIPTORS]
    const regular = PROVIDER_DESCRIPTORS.map(({ id }) => id)
    let m = listing(providers)
    await settle()
    expect(ids(m)).toEqual(regular)
    localStorage.setItem('brobot2.debugMode', 'true')
    m.unmount()
    m = listing(providers)
    await settle()
    expect(ids(m)).toEqual([...regular, 'lumen'])
    localStorage.removeItem('brobot2.debugMode')
    m.unmount()
    m = listing(providers)
    await settle()
    expect(ids(m)).toEqual(regular)
  })
  it('keeps an injected descriptor’s login wording without offering a bulk sign-in action', async () => {
    window.api.runtime.providerConnections = async () => fableConnectionFixtures()
    const check = window.api.runtime.checkProviderAuth
    window.api.runtime.checkProviderAuth = async (asked) =>
      (asked.provider as string) === 'fable'
        ? { state: 'usable', login: 'account', expiresAt: null }
        : check(asked)
    const descriptor = {
      ...PROVIDER_DESCRIPTORS.find((item) => item.id === 'codex')!,
      id: 'fable',
      displayName: 'Fable',
      debugOnly: false,
    }
    const m = listing([...PROVIDER_DESCRIPTORS, descriptor])
    await settle()
    expect(m.all('copy-all-sign-ins')).toHaveLength(0)
    expect(card(m, 'fable').textContent).toContain('Fable')
  })
  it('uses supplied success words for a fictional provider’s manual check', async () => {
    window.api.runtime.providerConnections = async () => fableConnectionFixtures()
    const check = window.api.runtime.checkProviderAuth
    const asked = vi.fn<typeof check>(async (request) =>
      (request.provider as string) === 'fable'
        ? { state: 'usable', login: 'account', expiresAt: null }
        : check(request),
    )
    window.api.runtime.checkProviderAuth = asked
    const descriptor = {
      ...PROVIDER_DESCRIPTORS[0],
      id: 'fable',
      displayName: 'Fable',
      debugOnly: false,
      signIn: {
        ...PROVIDER_DESCRIPTORS[0].signIn,
        manualProbe: true,
        manualProbeSuccess: 'Fable is ready to answer.',
      },
    }
    const m = listing([descriptor])
    await settle()
    const button = Array.from(card(m, 'fable').querySelectorAll('button')).find(
      (item) => item.textContent?.trim() === 'Check again',
    )!
    expect(button).toBeDefined()
    button.click()
    await settle()
    expect(asked.mock.calls.some(([request]) => request.probe === true)).toBe(true)
    expect(card(m, 'fable').textContent).toContain('Fable is ready to answer.')
    expect(card(m, 'fable').textContent).toContain('Ready')
    expect(card(m, 'fable').textContent).not.toContain('Claude sign-in works.')
  })
  it('opens Details with only that provider’s kept rules, then restores focus on Escape', async () => {
    const check = vi.spyOn(window.api.runtime, 'checkProviderAuth')
    const key = vi.spyOn(window.api.runtime, 'apiKeyStatus')
    const m = screen()
    await settle()
    const before = check.mock.calls.length
    const keysBefore = key.mock.calls.length
    details(m, 'claude').focus()
    details(m, 'claude').click()
    await settle()
    const dialog = m.q('provider-details-sheet')
    expect(dialog.closest('[role="dialog"]')).not.toBeNull()
    expect(dialog.closest('[role="dialog"]')!.contains(document.activeElement)).toBe(true)
    expect(dialog.textContent).toContain('Kept rules')
    expect(dialog.querySelectorAll('[data-cy="kept-rules-provider"]')).toHaveLength(1)
    expect(
      dialog.querySelector('[data-cy="kept-rules-provider"]')?.getAttribute('data-provider'),
    ).toBe('claude')
    await userEvent.keyboard('{Escape}')
    await settle()
    expect(m.host.querySelector('[data-cy="provider-details-sheet"]')).toBeNull()
    expect(document.activeElement).toBe(details(m, 'claude'))
    details(m, 'claude').click()
    await settle()
    // The card is already on the page, so opening its Details asks nothing again.
    expect(check).toHaveBeenCalledTimes(before)
    expect(key).toHaveBeenCalledTimes(keysBefore)
  })
  it('offers both ways to set up a signed-out provider', async () => {
    providersBridge(true)
    const m = screen()
    await settle()
    const empty = card(m, 'claude').querySelector('[data-cy="connections-empty"]')!
    expect(empty.querySelector('[data-cy="connection-add-sign-in"]')).not.toBeNull()
    expect(empty.querySelector('[data-cy="connection-add-api-key"]')).not.toBeNull()
  })
  it('starts and cancels the workspace sign-in from the existing Login section button', async () => {
    let finish!: (result: ProviderSignInResult) => void
    const pending = new Promise<ProviderSignInResult>((resolve) => {
      finish = resolve
    })
    const signIn = vi.spyOn(window.api.runtime, 'signInProvider').mockReturnValue(pending)
    const cancel = vi
      .spyOn(window.api.runtime, 'cancelProviderSignIn')
      .mockImplementation(async () => {
        finish({
          success: false,
          detail: 'canceled',
          state: { state: 'unknown', reason: 'canceled' },
        })
      })
    const capabilities = Object.fromEntries(
      PROVIDER_DESCRIPTORS.map(({ id, capabilities }) => [id, capabilities]),
    )
    const m = screen({ capabilities })
    await settle()
    m.q('provider-tile-codex').click()
    await settle()
    const item = card(m, 'codex').querySelector(
      '[data-cy="native-sign-in-again"]',
    ) as HTMLButtonElement
    expect(item.textContent?.trim()).toBe('Sign in again')
    expect(item.offsetWidth).toBeGreaterThan(0)
    expect(item.disabled).toBe(false)
    item.click()
    await settle()
    expect(signIn).toHaveBeenCalledExactlyOnceWith({
      provider: 'codex',
      profileId: 'brobot',
      connectionId: compatibilityConnectionId('codex', 'sign-in'),
    })
    m.q('provider-cancel-sign-in').click()
    await settle()
    expect(cancel).toHaveBeenCalledExactlyOnceWith({ provider: 'codex', profileId: 'brobot' })
    expect(card(m, 'codex').textContent).toContain('Ready')
  })
  it('a login notice updates the card without opening setup', async () => {
    const listeners = new Set<Parameters<typeof window.api.runtime.onProvidersChanged>[0]>()
    window.api.runtime.onProvidersChanged = (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
    const original = window.api.runtime.checkProviderAuth
    let signedOut = false
    window.api.runtime.checkProviderAuth = (asked) =>
      signedOut
        ? Promise.resolve({ state: 'absent', reason: 'No fictional login.', why: 'no-login' })
        : original(asked)
    const check = vi.spyOn(window.api.runtime, 'checkProviderAuth')
    const m = screen()
    await settle()
    expect(m.host.querySelector('[data-cy="provider-inline-setup"]')).toBeNull()
    check.mockClear()
    signedOut = true
    for (const listener of listeners) listener({ what: 'login', provider: 'claude' })
    await settle()
    expect(card(m, 'claude').querySelector('[data-cy="connections-empty"]')).not.toBeNull()
    // Each check names the sign-in connection the saved-key metadata resolves it to.
    expect(check.mock.calls.length).toBeGreaterThan(0)
    for (const call of check.mock.calls) expect(call).toEqual([CLAUDE_SIGN_IN])
    expect(m.host.querySelector('[data-cy="provider-inline-setup"]')).toBeNull()
  })
  it('discards an unsaved fictional key draft when setup closes', async () => {
    providersBridge(true)
    const save = vi.spyOn(window.api.runtime, 'setApiKey')
    const m = screen()
    await settle()
    const setUp = async () => {
      card(m, 'claude')
        .querySelector<HTMLButtonElement>('[data-cy="connection-add-sign-in"]')!
        .click()
      await settle()
      m.q('setup-use-key').click()
      await settle()
    }
    await setUp()
    await userEvent.fill(m.q('provider-key-input'), 'fictional-draft-only')
    await userEvent.keyboard('{Escape}')
    await settle()
    await setUp()
    expect((m.q('provider-key-input') as HTMLInputElement).value).toBe('')
    expect(save).not.toHaveBeenCalled()
  })
  it('reads kept rules once per opening and refreshes after removal', async () => {
    const read = vi.spyOn(window.api.runtime, 'keptRules')
    const remove = vi.spyOn(window.api.runtime, 'removeKeptRule')
    const m = screen()
    await settle()
    expect(read).not.toHaveBeenCalled()
    details(m, 'claude').click()
    await settle()
    expect(read).toHaveBeenCalledTimes(1)
    m.q('kept-rule-remove').click()
    await settle()
    expect(remove).toHaveBeenCalledWith({
      provider: 'claude',
      file: '/Users/someone/work/site/.claude/settings.local.json',
      kept: 'Bash(npm run test:*)',
    })
    expect(read).toHaveBeenCalledTimes(2)
    await userEvent.keyboard('{Escape}')
    await settle()
    details(m, 'codex').click()
    await settle()
    expect(read).toHaveBeenCalledTimes(3)
    expect(m.all('kept-rules-provider')).toHaveLength(1)
    expect(m.q('kept-rules-provider').getAttribute('data-provider')).toBe('codex')
  })
  it('uses At its limit for a stopped signed-in provider and Couldn’t check for unknown auth', async () => {
    const runtime = window.api.runtime
    const original = runtime.checkProviderAuth
    runtime.checkProviderAuth = async (asked) =>
      asked.provider === 'codex'
        ? { state: 'unknown', reason: 'The fictional service did not answer.' }
        : original(asked)
    const m = screen({
      warnings: {
        walls: [
          {
            provider: 'claude',
            standing: 'stopped',
            resetsAt: NOW + 3600000,
            said: [],
            meaning: [{ word: null, used: null, untimed: false }],
          },
        ],
        unread: false,
      },
    })
    await settle()
    expect(card(m, 'claude').textContent).toContain('At its limit')
    expect(card(m, 'codex').textContent).toContain("Couldn't check")
  })
  it('opens the requested setup provider through the existing Settings route', async () => {
    window.api.runtime.checkProviderAuth = async () => ({
      state: 'absent',
      reason: 'Fictional setup still needs a sign-in.',
    })
    const m = screen({ setupProvider: 'codex' })
    await settle()
    expect(card(m, 'codex').contains(m.q('provider-inline-setup'))).toBe(true)
    await userEvent.keyboard('{Escape}')
    await settle()
    expect(m.all('provider-inline-setup')).toHaveLength(0)
  })
})
