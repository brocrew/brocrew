import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settleTicks } from '../helpers/test-timing'
import { defineComponent, h, nextTick, provide, ref } from 'vue'
import { userEvent } from 'vitest/browser'
import {
  compatibilityConnectionId,
  PROVIDER_DESCRIPTORS,
  type ProviderConnection,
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
const row = (m: Mounted, provider: string) => {
  const found = m.host.querySelector<HTMLButtonElement>(
    `[data-cy="provider-row"][data-provider="${provider}"]`,
  )
  expect(found, 'a provider gets a row').not.toBeNull()
  return found!
}

function fableConnectionFixtures(): ProviderConnection[] {
  return providerConnectionFixtures()
    .filter((row) => row.provider === 'claude')
    .map((row) => ({
      ...row,
      id: `fable:${row.authMethod}`,
      provider: 'fable' as Provider,
    }))
}

describe('the Providers list opens the existing controls in one drawer', () => {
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
  it('draws descriptor rows with counts and the tightest usage reading, without cards on the page', async () => {
    const m = screen()
    await settle()
    expect(m.all('provider-row')).toHaveLength(PROVIDER_DESCRIPTORS.length)
    expect(row(m, 'claude').textContent).toContain('3 agents running')
    expect(row(m, 'claude').textContent).toContain('Weekly limit: 67% used')
    expect(row(m, 'claude').textContent).not.toContain('5-hour limit: 42%')
    expect(row(m, 'codex').textContent).toContain('1 agent running')
    expect(m.all('provider-card')).toHaveLength(0)
  })
  it('recomputes the usage reset countdown after the system clock moves back', async () => {
    const hour = 3_600_000
    const noon = Date.UTC(2026, 10, 28, 12)
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(noon)
    window.api.runtime.providerUsage = async () => ({
      claude: [
        {
          window: 'Fictional limit',
          connectionId: compatibilityConnectionId('claude', 'sign-in'),
          usedPercent: 28,
          resetsAt: noon + hour,
          at: noon - 2 * hour,
        },
      ],
      codex: [],
    })

    try {
      const m = screen({ clock: noon })
      await vi.advanceTimersByTimeAsync(0)
      await nextTick()
      expect(row(m, 'claude').textContent).toContain('resets in 1 h.')

      await vi.advanceTimersByTimeAsync(60_000)
      await nextTick()
      expect(row(m, 'claude').textContent).toContain('resets in 59 min.')

      vi.setSystemTime(noon - hour)
      await vi.advanceTimersByTimeAsync(60_000)
      await nextTick()
      expect(row(m, 'claude').textContent).toContain('resets in 1 h 59 min.')
    } finally {
      unmountAll()
      vi.useRealTimers()
    }
  })

  it('adds a made-up descriptor row and letter mark without another UI branch', async () => {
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
            descriptors: [...PROVIDER_DESCRIPTORS, cedar],
            capabilities: null,
            warnings: { walls: [], unread: false },
            clock: NOW,
          })
      },
    })
    const m = mount(listed, {}, { width: 1180, height: 900 })
    await settle()
    expect(m.all('provider-row')).toHaveLength(3)
    expect(row(m, 'fable').textContent).toContain('Fable')
    expect(row(m, 'fable').querySelector('[data-provider-mark="fable"]')?.textContent).toContain(
      'F',
    )
    row(m, 'fable').click()
    await settle()
    expect(m.q('provider-drawer').textContent).toContain('Fable')
    expect(m.q('provider-card').getAttribute('data-provider')).toBe('fable')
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
    let m = screen({ descriptors: [experiment, ...PROVIDER_DESCRIPTORS] })
    await settle()
    const ids = () => m.all('provider-row').map((item) => item.getAttribute('data-provider'))
    expect(ids()).toEqual(['claude', 'codex'])
    localStorage.setItem('brobot2.debugMode', 'true')
    m.unmount()
    m = screen({ descriptors: [experiment, ...PROVIDER_DESCRIPTORS] })
    await settle()
    expect(ids()).toEqual(['claude', 'codex', 'lumen'])
    row(m, 'lumen').click()
    await settle()
    expect(m.q('provider-card').getAttribute('data-provider')).toBe('lumen')
    localStorage.removeItem('brobot2.debugMode')
    m.unmount()
    m = screen({ descriptors: [experiment, ...PROVIDER_DESCRIPTORS] })
    await settle()
    expect(ids()).toEqual(['claude', 'codex'])
    expect(m.host.querySelector('[data-cy="provider-drawer"]')).toBeNull()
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
    const m = screen({ descriptors: [...PROVIDER_DESCRIPTORS, descriptor] })
    await settle()
    row(m, 'fable').click()
    await settle()
    expect(m.all('copy-all-sign-ins')).toHaveLength(0)
    expect(m.q('provider-card').textContent).toContain('Fable')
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
    const m = screen({ descriptors: [descriptor] })
    await settle()
    row(m, 'fable').click()
    await settle()
    const button = Array.from(m.q('provider-card').querySelectorAll('button')).find(
      (item) => item.textContent?.trim() === 'Check again',
    )!
    expect(button).toBeDefined()
    button.click()
    await settle()
    expect(asked.mock.calls.some(([request]) => request.probe === true)).toBe(true)
    expect(m.q('provider-card').textContent).toContain('Fable is ready to answer.')
    expect(m.q('provider-card').textContent).toContain('Ready')
    expect(m.q('provider-card').textContent).not.toContain('Claude sign-in works.')
  })
  it('opens the reused card and only that provider’s kept rules, then restores focus on Escape', async () => {
    const check = vi.spyOn(window.api.runtime, 'checkProviderAuth')
    const key = vi.spyOn(window.api.runtime, 'apiKeyStatus')
    const m = screen()
    await settle()
    const before = check.mock.calls.length
    const keysBefore = key.mock.calls.length
    row(m, 'claude').focus()
    row(m, 'claude').click()
    await settle()
    const dialog = m.q('provider-drawer')
    expect(dialog.closest('[role="dialog"]')).not.toBeNull()
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(dialog.querySelector('[data-cy="provider-card"][data-provider="claude"]')).not.toBeNull()
    expect(dialog.querySelector('[data-cy="provider-card"][data-provider="codex"]')).toBeNull()
    expect(dialog.textContent).toContain('Kept rules')
    expect(dialog.querySelectorAll('[data-cy="kept-rules-provider"]')).toHaveLength(1)
    expect(
      dialog.querySelector('[data-cy="kept-rules-provider"]')?.getAttribute('data-provider'),
    ).toBe('claude')
    expect(check.mock.calls.slice(before)).toEqual([[CLAUDE_SIGN_IN]])
    await userEvent.keyboard('{Escape}')
    await settle()
    expect(m.host.querySelector('[data-cy="provider-drawer"]')).toBeNull()
    expect(document.activeElement).toBe(row(m, 'claude'))
    row(m, 'claude').click()
    await settle()
    expect(check.mock.calls.slice(before)).toEqual([[CLAUDE_SIGN_IN], [CLAUDE_SIGN_IN]])
    expect(key).toHaveBeenCalledTimes(keysBefore)
  })
  it('puts setup first when signed out, without a tested-version badge or repeated instruction', async () => {
    providersBridge(true)
    const m = screen()
    await settle()
    expect(row(m, 'claude').textContent).toContain('Needs setup')
    row(m, 'claude').click()
    await settle()
    const dialog = m.q('provider-drawer')
    expect(dialog.querySelector('[data-cy="provider-inline-setup"]')).not.toBeNull()
    expect(dialog.textContent).not.toContain('Tested version')
    expect(dialog.textContent?.match(/Sign in or use an API key\./g)).toHaveLength(1)
  })
  it('moves Set up into the options menu after the provider is Ready', async () => {
    const m = screen()
    await settle()
    row(m, 'claude').click()
    await settle()
    const dialog = m.q('provider-drawer')
    expect(dialog.querySelector('[data-cy="provider-set-up"]')).toBeNull()
    m.q('provider-options').click()
    await settle()
    m.q('provider-set-up').focus()
    await userEvent.keyboard('{Enter}')
    await settle()
    expect(dialog.querySelector('[data-cy="provider-inline-setup"]')).not.toBeNull()
    expect(m.q('provider-inline-setup').contains(document.activeElement)).toBe(true)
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
    row(m, 'codex').click()
    await settle()
    const item = m.q('native-sign-in-again') as HTMLButtonElement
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
    expect(row(m, 'codex').textContent).toContain('Ready')
  })
  it('a login notice updates the row without restarting setup inside an open drawer', async () => {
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
    const key = vi.spyOn(window.api.runtime, 'apiKeyStatus')
    const m = screen()
    await settle()
    row(m, 'claude').click()
    await settle()
    expect(m.host.querySelector('[data-cy="provider-inline-setup"]')).toBeNull()
    signedOut = true
    for (const listener of listeners) listener({ what: 'login', provider: 'claude' })
    await settle()
    expect(row(m, 'claude').textContent).toContain('Needs setup')
    expect(check.mock.calls.filter(([input]) => input.connectionId === undefined)).toEqual([
      [{ provider: 'claude', profileId: DEFAULT_PROFILE_ID }],
      [{ provider: 'codex', profileId: DEFAULT_PROFILE_ID }],
      [{ provider: 'claude', profileId: DEFAULT_PROFILE_ID }],
    ])
    expect(check.mock.calls.filter(([input]) => input.connectionId !== undefined)).toEqual([
      [CLAUDE_SIGN_IN],
      [CLAUDE_SIGN_IN],
    ])
    expect(key).toHaveBeenCalledTimes(3)
    expect(m.host.querySelector('[data-cy="provider-inline-setup"]')).toBeNull()
    await userEvent.keyboard('{Escape}')
    await settle()
    row(m, 'claude').click()
    await settle()
    expect(m.q('provider-inline-setup')).toBeDefined()
  })
  it('discards an unsaved fictional key draft when the drawer closes', async () => {
    providersBridge(true)
    const save = vi.spyOn(window.api.runtime, 'setApiKey')
    const m = screen()
    await settle()
    row(m, 'claude').click()
    await settle()
    m.q('setup-use-key').click()
    await settle()
    await userEvent.fill(m.q('setup-key-input'), 'fictional-draft-only')
    await userEvent.keyboard('{Escape}')
    await settle()
    row(m, 'claude').click()
    await settle()
    m.q('setup-use-key').click()
    await settle()
    expect((m.q('setup-key-input') as HTMLInputElement).value).toBe('')
    expect(save).not.toHaveBeenCalled()
  })
  it('reads kept rules once per opening and refreshes after removal', async () => {
    const read = vi.spyOn(window.api.runtime, 'keptRules')
    const remove = vi.spyOn(window.api.runtime, 'removeKeptRule')
    const m = screen()
    await settle()
    expect(read).not.toHaveBeenCalled()
    row(m, 'claude').click()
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
    row(m, 'codex').click()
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
    expect(row(m, 'claude').textContent).toContain('At its limit')
    expect(row(m, 'claude').textContent).not.toContain('Ready')
    expect(row(m, 'codex').textContent).toContain("Couldn't check")
  })
  it('opens the requested setup provider through the existing Settings route', async () => {
    window.api.runtime.checkProviderAuth = async () => ({
      state: 'absent',
      reason: 'Fictional setup still needs a sign-in.',
    })
    const m = screen({ setupProvider: 'codex' })
    await settle()
    expect(m.q('provider-drawer').textContent).toContain('Codex')
    expect(m.q('provider-inline-setup')).toBeDefined()
    await userEvent.keyboard('{Escape}')
    await settle()
    expect(document.activeElement).toBe(row(m, 'codex'))
  })
})
