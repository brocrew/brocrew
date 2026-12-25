import { WAITS_FOR_THE_BROWSER } from './claude-setup-state.fixture'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { settleTicks } from '../helpers/test-timing'
import { page } from 'vitest/browser'
import { nextTick } from 'vue'
import ProvidersScreen from '../../src/renderer/src/components/ProvidersScreen.vue'
import SignInPanel from '../../src/renderer/src/components/SignInPanel.vue'
import { compatibilityConnectionId } from '@brobot2/shared'
import { providersBridge } from '../../look/fixtures/providers'
import {
  DEFAULT_PROFILE_ID,
  type AuthState,
  type RuntimeBridge,
} from '../../src/shared/runtime-ipc'
import type { ProviderSetupBridge, ProviderSetupState } from '../../src/shared/provider-setup'
import { CAPABILITY_FIXTURE } from '../provider-capability-fixture'
import { forgetProfileSignIns } from '../../src/renderer/src/composables/useProfileSignIn'
import { assertDrawn, drawnReady } from './drawn'
import { mount, unmountAll, visible } from './harness'

const READY: AuthState = {
  state: 'usable',
  login: 'account',
  plan: 'Max',
  expiresAt: Date.UTC(2026, 10, 28),
}
const REFUSED: AuthState = {
  state: 'stale',
  reason: 'Claude rejected this sign-in. Sign in again.',
}
const SETUP: ProviderSetupState = {
  provider: 'claude',
  supported: { install: true, signIn: true },
  available: true,
  phase: 'idle',
  progress: '',
  error: null,
  details: null,
  exitCode: null,
}

function fixture(initial: AuthState = READY) {
  localStorage.clear()
  localStorage.removeItem('brobot2.debugMode')
  providersBridge()
  let auth = initial
  let probeReply: AuthState | null = null
  const authListeners = new Set<Parameters<RuntimeBridge['onProvidersChanged']>[0]>()
  const setupListeners = new Set<Parameters<ProviderSetupBridge['onState']>[0]>()
  const original = window.api.runtime.checkProviderAuth
  const check = vi.fn<RuntimeBridge['checkProviderAuth']>(async (input) => {
    if (input.provider !== 'claude') return original(input)
    if (input.probe && probeReply !== null) auth = probeReply
    return auth
  })
  let setup = SETUP
  const providerSetup: ProviderSetupBridge = {
    state: async () => setup,
    onState: (listener) => {
      setupListeners.add(listener)
      return () => {
        setupListeners.delete(listener)
      }
    },
    install: async () => ({ ok: true }),
    signIn: vi.fn<ProviderSetupBridge['signIn']>(async () => {
      setup = {
        ...SETUP,
        phase: 'signing-in',
        progress: 'Finish signing in in your browser.',
      }
      for (const listener of setupListeners) listener(setup)
      return { ok: true }
    }),
    cancel: vi.fn<ProviderSetupBridge['cancel']>(async () => ({ ok: true })),
  }
  window.api = {
    ...window.api,
    providerSetup,
    runtime: {
      ...window.api.runtime,
      checkProviderAuth: check,
      onProvidersChanged: (listener) => {
        authListeners.add(listener)
        return () => {
          authListeners.delete(listener)
        }
      },
    },
  }
  return {
    check,
    providerSetup,
    checked(next: AuthState) {
      auth = next
    },
    replyToProbe(next: AuthState) {
      probeReply = next
    },
    setupIs(next: ProviderSetupState) {
      setup = next
      for (const listener of setupListeners) listener(setup)
    },
    rejected() {
      auth = REFUSED
      for (const listener of authListeners) listener({ provider: 'claude', what: 'login' })
    },
  }
}

const settle = (): Promise<void> =>
  settleTicks(nextTick, { rounds: 5, timerMs: 0, tickFirst: true })
async function screen() {
  await page.viewport(1280, 1000)
  const m = mount(
    ProvidersScreen,
    {
      capabilities: CAPABILITY_FIXTURE,
      warnings: { walls: [], unread: false },
      clock: Date.UTC(2026, 9, 30),
    },
    { width: 1180, height: 900 },
  )
  await settle()
  const login = m.q('provider-status')
  expect(
    login.closest('[data-cy="provider-connection"]')?.querySelector('.facts dd')?.textContent,
  ).toContain('Subscription')
  expect(login.querySelector('button.fold')).toBeNull()
  expect(visible(login)).toBe(true)
  return m
}
afterEach(() => {
  unmountAll()
  forgetProfileSignIns()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'api')
})

const TIMED_OUT: AuthState = {
  state: 'unknown',
  reason: 'Sign-in check timed out. Check again.',
  timedOut: true,
}
const buttonsIn = (host: Element): readonly (string | undefined)[] =>
  [...host.querySelectorAll('button')].map((button) => button.textContent?.trim())

describe('a sign-in check that runs out of time', () => {
  it('leaves a working sign-in Ready, says it timed out and claims no success', async () => {
    const api = fixture()
    const m = await screen()
    api.check.mockImplementationOnce(async () => TIMED_OUT)
    const check = [...m.q('native-sign-in-again').parentElement!.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Check again',
    )!
    check.click()
    await settle()
    expect(m.q('connection-status').innerText).toBe('Ready')
    expect(m.all('native-sign-in')).toHaveLength(0)
    expect(m.q('provider-auth-notice').innerText).toBe('The check timed out. Check again.')
    expect(
      m
        .q('provider-auth-notice')
        .nextElementSibling?.querySelector('[data-cy="error-details-text"]')?.textContent,
    ).toBe('Sign-in check timed out. Check again.')
  })

  it('says the check failed and keeps the plan and end date the last good read gave', async () => {
    const api = fixture({ ...READY, account: 'ann@example.test' })
    const m = await screen()
    const row = () => m.q('provider-status').closest('[data-cy="provider-connection"]')!
    expect(row().textContent).toContain('Plan')
    api.check.mockImplementationOnce(async () => ({
      state: 'unknown',
      reason: 'Fictional program could not be asked.',
    }))
    const check = [...m.q('native-sign-in-again').parentElement!.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Check again',
    )!
    check.click()
    await settle()
    expect(m.q('connection-status').innerText).toBe("Couldn't check")
    expect(row().textContent).toContain('Max')
    expect(row().textContent).toContain('ann@example.test')
    expect(row().textContent).toContain('November 28, 2026')
  })

  it('with no sign-in known to work, offers only to ask again', async () => {
    fixture(TIMED_OUT)
    const m = await screen()
    expect(m.q('provider-auth-result').innerText).toBe('The check timed out.')
    expect(m.all('native-sign-in')).toHaveLength(0)
    expect(m.all('provider-set-up')).toHaveLength(0)
    expect(m.all('provider-key-prompt')).toHaveLength(0)
    const login = m.q('provider-status')
    expect(buttonsIn(login)).toContain('Check again')
    expect(login.textContent).not.toContain('Sign in with')
  })

  it('in the sign-in panel, offers neither a sign-in nor a copy', async () => {
    const m = mount(SignInPanel, {
      state: TIMED_OUT,
      signIn: { state: 'available', checkedAgainst: 'fictional' },
      reprovision: { state: 'available', checkedAgainst: 'fictional' },
      busy: 'idle',
      notice: null,
    })
    await settle()
    expect(m.q('sign-in-reason').textContent).toBe('The check timed out.')
    expect(m.all('sign-in-start')).toHaveLength(0)
    expect(m.all('sign-in-reprovision')).toHaveLength(0)
    expect(m.all('sign-in-caveat')).toHaveLength(0)
    expect(m.all('sign-in-check')).toHaveLength(1)
  })
})

describe('Claude recovery on the real Providers page', () => {
  it('offers native Sign in again even while the local login still says Ready', async () => {
    const api = fixture()
    const m = await screen()
    expect(m.q('connection-status').innerText).toBe('Ready')
    const action = m.q('native-sign-in-again') as HTMLButtonElement
    expect(visible(action)).toBe(true)
    expect(action.disabled).toBe(false)
    await drawnReady()
    assertDrawn(action, 'card Sign in again')
    if (import.meta.env.VITE_CLAUDE_CAPTURE)
      await page.screenshot({
        element: m.q('provider-card'),
        path: `${import.meta.env.VITE_CLAUDE_CAPTURE}/drawer-current.png`,
      })
    action.click()
    await settle()
    expect(api.providerSetup.signIn).toHaveBeenCalledExactlyOnceWith('claude')
    expect(m.q('native-setup-progress').innerText).toBe('Finish signing in in your browser.')
  })

  it('a rejection notice replaces Ready and keeps the native recovery action enabled', async () => {
    const api = fixture()
    const m = await screen()
    api.rejected()
    await settle()
    expect(m.q('connection-status').innerText).not.toBe('Ready')
    const action = m.q('native-sign-in') as HTMLButtonElement
    expect(visible(action)).toBe(true)
    expect(action.innerText).toBe('Sign in again')
    expect(action.disabled).toBe(false)
    if (import.meta.env.VITE_CLAUDE_CAPTURE)
      await page.screenshot({
        element: m.q('provider-card'),
        path: `${import.meta.env.VITE_CLAUDE_CAPTURE}/drawer-rejected.png`,
      })
    action.click()
    await settle()
    expect(api.providerSetup.signIn).toHaveBeenCalledExactlyOnceWith('claude')
  })

  it('Check again probes once, shows the failed result and removes Ready', async () => {
    const api = fixture()
    const m = await screen()
    expect(api.check.mock.calls.every(([input]) => input.probe !== true)).toBe(true)
    api.replyToProbe({
      state: 'unknown',
      reason: 'Claude sign-in could not be verified. Try again or sign in again.',
    })
    const actions = m.q('native-sign-in-again').parentElement!
    const check = [...actions.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Check again',
    )!
    check.click()
    await settle()
    expect(api.check.mock.calls.filter(([input]) => input.probe === true)).toHaveLength(1)
    expect(api.check).toHaveBeenCalledWith({
      provider: 'claude',
      profileId: DEFAULT_PROFILE_ID,
      connectionId: compatibilityConnectionId('claude', 'sign-in'),
      probe: true,
    })
    expect(m.q('connection-status').innerText).not.toBe('Ready')
    expect(m.q('provider-auth-result').innerText).toBe("Couldn't check the sign-in.")
    expect(
      m.q('provider-auth-result').parentElement?.querySelector('[data-cy="error-details-text"]')
        ?.textContent,
    ).toContain('could not be verified')
    expect((m.q('native-sign-in') as HTMLButtonElement).disabled).toBe(false)
  })

  it('a successful manual probe restores the connection Ready status and recovery action', async () => {
    const api = fixture()
    const m = await screen()
    api.rejected()
    await settle()
    api.replyToProbe(READY)
    const actions = m.q('native-sign-in').parentElement!
    const check = [...actions.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Check again',
    )!
    check.click()
    await settle()
    expect(api.check.mock.calls.filter(([input]) => input.probe === true)).toHaveLength(1)
    expect(m.q('connection-status').innerText).toBe('Ready')
    const again = m.q('native-sign-in-again')
    expect(visible(again)).toBe(true)
    expect(
      again.closest('[data-cy=provider-connection]')?.querySelector('[data-cy=connection-status]')
        ?.textContent,
    ).toBe('Ready')
    expect(m.q('provider-auth-notice').innerText).toBe('Sign-in works.')
    expect(
      m
        .q('provider-auth-notice')
        .nextElementSibling?.querySelector('[data-cy="error-details-text"]')?.textContent,
    ).toBe('Claude sign-in works.')
  })

  it('shows a pending check once and restores recovery controls when it ends', async () => {
    const api = fixture()
    const m = await screen()
    api.rejected()
    await settle()
    let finish!: (result: AuthState) => void
    api.check.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const signIn = m.q('native-sign-in') as HTMLButtonElement
    const check = [...signIn.parentElement!.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Check again',
    )!
    check.click()
    await settle()
    expect(check.innerText).toBe('Checking…')
    expect(check.disabled).toBe(true)
    expect(signIn.disabled).toBe(true)
    check.click()
    expect(api.check.mock.calls.filter(([input]) => input.probe === true)).toHaveLength(1)
    api.checked(READY)
    finish(READY)
    await settle()
    expect(m.q('connection-status').innerText).toBe('Ready')
    expect((m.q('native-sign-in-again') as HTMLButtonElement).disabled).toBe(false)
  })

  it('a sign-in that was cancelled is told only where the person pressed Cancel', async () => {
    const api = fixture(REFUSED)
    const cancelled = { ...SETUP, phase: 'cancelled', progress: 'Sign-in cancelled.' } as const
    api.setupIs(cancelled)
    const m = await screen()
    expect(m.q('provider-status').innerText).toContain('Sign-in no longer works.')
    expect(m.q('provider-status').innerText).not.toContain('cancelled')

    m.q('native-sign-in').click()
    await settle()
    const cancel = [...m.q('provider-status').querySelectorAll('button')].find(
      (button) => button.innerText === 'Cancel sign-in',
    )!
    cancel.click()
    api.setupIs(cancelled)
    await settle()
    expect(m.q('provider-status').innerText).toContain('Sign-in cancelled.')
  })

  it.each(['while the card is open', 'before it was opened'])(
    'a sign-in completed %s is not told once Claude refuses it',
    async (when) => {
      const api = fixture()
      const completed = {
        ...SETUP,
        phase: 'signed-in',
        progress: 'The fictional sign-in completed.',
      } as const
      if (when === 'before it was opened') api.setupIs(completed)
      const m = await screen()
      if (when === 'while the card is open') {
        m.q('native-sign-in-again').click()
        await settle()
        api.setupIs(completed)
        await vi.waitFor(() => expect(m.q('provider-auth-notice').innerText).toBe('Signed in.'))
      }
      api.rejected()
      await vi.waitFor(() =>
        expect(m.q('provider-status').innerText).toContain('Sign-in no longer works.'),
      )
      expect(m.q('provider-status').innerText).not.toContain('completed')
    },
  )

  it('where a sign-in ran out and the browser does not open, the command and Check again are the way on', async () => {
    const api = fixture(REFUSED)
    const m = await screen()
    m.q('native-sign-in').click()
    await settle()
    api.setupIs(WAITS_FOR_THE_BROWSER)
    await settle()
    const place = m.q('provider-status')
    expect(place.innerText).toContain(
      "Browser didn't open? Run this in Terminal, then press Check again.",
    )
    expect(place.innerText).not.toContain('Waiting for Claude Code')
    expect(m.q('setup-command').textContent).toBe('~/fictional/claude auth login')
    expect(m.q('setup-copy').textContent?.trim()).toBe('Copy command')
    const again = [...place.querySelectorAll('button')].find((b) => b.innerText === 'Check again')!
    expect(again.disabled).toBe(false)

    // Pressed too early, the sign-in under way goes on.
    again.click()
    await settle()
    expect(api.providerSetup.cancel).not.toHaveBeenCalled()
    expect(m.all('setup-command')).toHaveLength(1)

    api.replyToProbe(READY)
    again.click()
    await vi.waitFor(() => expect(m.q('connection-status').innerText).toBe('Ready'))
    // What still waited for the browser is ended, and nobody is told of a cancelled sign-in.
    await vi.waitFor(() =>
      expect(api.providerSetup.cancel).toHaveBeenCalledExactlyOnceWith('claude'),
    )
    api.setupIs({ ...SETUP, phase: 'cancelled', progress: 'Sign-in cancelled.' })
    await settle()
    expect(m.all('setup-command')).toHaveLength(0)
    expect(m.q('provider-status').innerText).not.toContain('cancelled')
  })

  it.each([
    ['finds the old one', READY],
    [
      'gets no answer',
      { state: 'unknown', reason: 'The fictional check timed out.', timedOut: true } as const,
    ],
  ])(
    'a check beside a sign-in that works, and that %s, leaves the new one under way',
    async (_, answer) => {
      const api = fixture()
      api.replyToProbe(answer)
      const m = await screen()
      m.q('native-sign-in-again').click()
      await settle()
      api.setupIs(WAITS_FOR_THE_BROWSER)
      await settle()
      const place = m.q('provider-status')
      expect(m.all('setup-command')).toHaveLength(0)
      expect(place.innerText).toContain(WAITS_FOR_THE_BROWSER.progress)
      const checks = api.check.mock.calls.length
      ;[...place.querySelectorAll('button')].find((b) => b.innerText === 'Check again')!.click()
      await vi.waitFor(() => expect(api.check.mock.calls.length).toBeGreaterThan(checks))
      await settle()
      expect(api.providerSetup.cancel).not.toHaveBeenCalled()
      expect(place.innerText).toContain('Cancel sign-in')
    },
  )
})
