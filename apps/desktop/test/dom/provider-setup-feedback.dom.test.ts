import { providerConnectionFixtures } from '../../look/fixtures/providers'
import { createModelLists } from '../lib/provider-launch-fixture'
import { deferred } from '../helpers/test-timing'
import { providerDescriptor } from '@brobot2/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import { ScreenCard } from './the-screens-card'

import {
  limitsDisplayWords,
  type LimitsDisplayState,
} from '../../src/renderer/src/lib/limits-display'
import type {
  AuthState,
  Provider,
  ProviderCapabilityMap,
  ProviderVersion,
  RuntimeBridge,
} from '../../src/shared/runtime-ipc'
import { mount, unmountAll, visible, type Mounted } from './harness'

const NOW = Date.UTC(2026, 9, 24, 12)
const USABLE: AuthState = { state: 'usable', login: 'account', expiresAt: null }
const ABSENT: AuthState = { state: 'absent', why: 'no-login', reason: 'No fictional login.' }
const UNKNOWN: AuthState = { state: 'unknown', reason: 'The fictional login could not be read.' }
const EXPIRED: AuthState = {
  state: 'absent',
  why: 'expired',
  reason: 'The fictional login expired.',
}
const PROGRAM: ProviderVersion = {
  version: '2.1.290',
  program: {
    standing: 'tested',
    from: 'native-installer',
    path: 'C:\\Users\\Example Tester\\.local\\bin\\claude.exe',
    version: '2.1.290',
    tested: { oldest: '2.1.257', newest: '2.1.290' },
    said: 'A tested fictional program.',
    help: null,
    others: [],
    updatedFrom: null,
  },
}
const COMMAND = "& 'C:\\Users\\Example O''Tester\\.local\\bin\\claude.exe'"
const INSTRUCTIONS = 'Type /login in Claude Code, then come back.'

const settled = async () => {
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()
  }
}
const words = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

afterEach(() => {
  unmountAll()
  delete (window as { api?: unknown }).api
  Reflect.deleteProperty(navigator, 'clipboard')
})

function limits(): LimitsDisplayState {
  return {
    status: 'ready',
    reading: {
      operation: 1,
      databaseEpoch: 1,
      signInEpoch: 1,
      pinStartedAt: NOW,
      pinFinishedAt: NOW,
      evaluatedAt: NOW,
      usageAt: NOW,
      finishedAt: NOW,
      walked: {
        walk: 'every-provider-wall-recently-recorded',
        rows: [],
        ledgers: 1,
        rowsUnread: 0,
      },
    },
  }
}

function card(provider: Provider = 'claude', initial: AuthState = ABSENT, setupRequested = false) {
  const auth = ref<AuthState>(initial)
  const copied: string[] = []
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (value: string) => void copied.push(value) },
  })
  const runtime = {
    providerConnections: async () => providerConnectionFixtures(),
    onProvidersChanged: () => () => {},
    checkProviderAuth: vi.fn(async () => auth.value),
    apiKeyStatus: vi.fn(async () => ({ provider, set: false, setAt: null, inUse: false })),
    signInProvider: vi.fn<RuntimeBridge['signInProvider']>(async () => ({
      success: true,
      state: USABLE,
      presentation: { message: `Signed in to ${providerDescriptor(provider).displayName}.` },
    })),
    reprovisionProviderAuth: vi.fn(),
    cancelProviderSignIn: vi.fn(),
  }
  ;(window as unknown as { api: unknown }).api = { runtime }
  const access = { state: 'absent', reason: 'Use the external tool.', checkedAgainst: 'fictional' }
  const capabilities = {
    [provider]: {
      signIn: provider === 'codex' ? { state: 'available' } : access,
      reprovisionAuth: access,
    },
  } as unknown as ProviderCapabilityMap
  const props = reactive({
    provider,
    setupRequested,
    descriptor: providerDescriptor(provider),
    capabilities,
    limit: null,
    limitsRead: true,
    limitsDisplay: limits(),
    clock: NOW,
    version: PROGRAM as ProviderVersion,
    readings: [],
    resources: null,
    resourcesPaused: false,
    resourcesError: null,
    loginMoved: 0,
    lists: createModelLists(() => ({
      modelList: async () => ({
        provider,
        notAsked: null,
        standIn: null,
        models: [],
        lastPicked: null,
        startsOn: null,
      }),
      addHandAddedModel: async () => [],
      deleteHandAddedModel: async () => [],
    })),
    setup: {
      tool: 'Claude Code',
      install: { command: 'fictional-install', docs: 'https://example.invalid/setup' },
      signInCommand: COMMAND,
      signInInstructions: INSTRUCTIONS,
      platform: 'Windows' as const,
      shell: 'PowerShell' as const,
    },
    readVersions: vi.fn(async () => undefined),
  })
  // A card is a size container: it takes its width from the block around it, as on the page.
  const host = defineComponent({
    setup: () => () => h('div', { style: 'width:100%' }, [h(ScreenCard, { ...props })]),
  })
  const m = mount(host, {}, { width: 760, height: 1400 })
  return { m, auth, runtime, props, copied }
}

/** Setting the subscription up starts from its first-run tile. */
async function begin(m: Mounted) {
  m.q('connection-add-sign-in').click()
  await settled()
}

async function failCheck(out: ReturnType<typeof card>, failed: AuthState = ABSENT) {
  await settled()
  await begin(out.m)
  out.m.q('setup-sign-in').click()
  await settled()
  out.auth.value = failed
  out.m.q('setup-check').click()
  await settled()
  expect(out.m.all('setup-done')).toHaveLength(0)
  expect(words(out.m.q('provider-inline-setup'))).toContain('Not connected.')
}

function cancel(m: Mounted) {
  const button = [...m.q('provider-inline-setup').querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === 'Cancel',
  )!
  button.click()
}

describe('setup feedback follows the latest facts', () => {
  it('keeps explicit setup open when its initial signed-in reading arrives passively', async () => {
    const out = card('codex', USABLE, true)
    await settled()
    expect(out.m.all('provider-inline-setup')).toHaveLength(1)
    expect(out.m.q('setup-sign-in')).toBeDefined()
    expect((out.m.q('setup-check') as HTMLButtonElement).disabled).toBe(false)
  })

  it('renders opaque browser-completion words and keeps failed outcomes on their own detail', async () => {
    const out = card('codex')
    out.runtime.signInProvider.mockResolvedValueOnce({
      success: true,
      state: USABLE,
      presentation: { message: 'Fable has connected this workspace.' },
    })
    await settled()
    await begin(out.m)
    // The host lists the connection once its sign-in works.
    out.auth.value = USABLE
    out.m.q('setup-sign-in').click()
    await settled()
    expect(words(out.m.q('provider-auth-notice'))).toBe('Signed in.')
    const completion = out.m.q('provider-auth-notice').nextElementSibling as HTMLDetailsElement
    expect(completion.open).toBe(false)
    completion.open = true
    expect(completion.textContent).toContain('Fable has connected this workspace.')
    out.m.unmount()
    const failed = card('codex')
    failed.runtime.signInProvider.mockResolvedValueOnce({
      success: false,
      state: ABSENT,
      detail: 'The fictional sign-in was cancelled.',
      presentation: { message: 'Do not show success.' },
    })
    await settled()
    await begin(failed.m)
    failed.m.q('setup-sign-in').click()
    await settled()
    expect(words(failed.m.q('provider-inline-setup').querySelector('[role="status"]')!)).toBe(
      "Couldn't sign in. Try again.",
    )
    expect(
      failed.m.q('provider-inline-setup').querySelector('[data-cy="error-details-text"]')
        ?.textContent,
    ).toBe('The fictional sign-in was cancelled.')
    expect(failed.m.q('provider-inline-setup').textContent).not.toContain('Do not show success')
  })

  it.each(['succeeds', 'fails'] as const)(
    'can dismiss the sheet before the browser sign-in %s',
    async (outcome) => {
      const out = card('codex')
      const { promise, resolve } = deferred<Awaited<ReturnType<RuntimeBridge['signInProvider']>>>()
      out.runtime.signInProvider.mockReturnValueOnce(promise)
      await settled()
      await begin(out.m)
      out.m.q('setup-sign-in').click()
      await settled()
      out.m.q('close-overlay').click()
      await settled()
      expect(out.m.all('provider-inline-setup')).toHaveLength(0)
      expect(out.runtime.cancelProviderSignIn).not.toHaveBeenCalled()

      if (outcome === 'succeeds') {
        out.auth.value = USABLE
        resolve({ success: true, state: USABLE })
        await vi.waitFor(() => expect(words(out.m.q('connection-status'))).toBe('Ready'))
      } else {
        resolve({ success: false, state: ABSENT, detail: 'Fictional sign-in failed.' })
        await vi.waitFor(() => expect(words(out.m.host)).toContain("Couldn't sign in. Try again."))
        expect(words(out.m.q('error-details-text'))).toContain('Fictional sign-in failed.')
      }
    },
  )

  it('shows no failure after a sign-in the person cancelled', async () => {
    const out = card('codex')
    out.runtime.signInProvider.mockResolvedValueOnce({
      success: false,
      detail: 'canceled',
      state: { state: 'unknown', reason: 'canceled' },
    })
    await settled()
    await begin(out.m)
    out.m.q('setup-sign-in').click()
    await settled()

    const setup = out.m.q('provider-inline-setup')
    expect(words(setup)).not.toContain("Couldn't")
    expect(words(setup)).not.toContain('canceled')
    expect(words(setup)).not.toContain('Finish signing in')
    expect((out.m.q('setup-sign-in') as HTMLButtonElement).disabled).toBe(false)
  })

  it.each([ABSENT, UNKNOWN, EXPIRED])(
    'drops an obsolete $state check failure from Done and the normal Login section',
    async (failed) => {
      const out = card()
      await failCheck(out, failed)
      out.auth.value = USABLE
      out.m.q('setup-check').click()
      await settled()
      expect(out.m.all('provider-inline-setup')).toHaveLength(0)
      expect(words(out.m.q('connection-status'))).toBe('Ready')
      expect(words(out.m.q('provider-status'))).not.toContain('Not connected.')
    },
  )

  it.each(['check-again', 'login-change'] as const)(
    'drops obsolete feedback when %s updates Login after leaving setup',
    async (event) => {
      const out = card()
      // An expired sign-in stays listed, with its own Check again.
      await failCheck(out, EXPIRED)
      cancel(out.m)
      await settled()
      out.auth.value = USABLE
      if (event === 'check-again') out.m.q('sign-in-check').click()
      else out.props.loginMoved++
      await settled()
      expect(words(out.m.q('connection-status'))).toBe('Ready')
      expect(words(out.m.q('provider-status'))).not.toContain('Not connected.')
    },
  )

  it('finishes setup after successful sign-in and keeps its notice through a normal recheck', async () => {
    const out = card('codex')
    await settled()
    await begin(out.m)
    out.auth.value = USABLE
    out.m.q('setup-sign-in').click()
    await settled()
    expect(out.m.all('provider-inline-setup')).toHaveLength(0)
    const checks = out.runtime.checkProviderAuth.mock.calls.length
    const check = [...out.m.q('provider-status').querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Check again',
    )!
    check.click()
    await settled()
    expect(out.runtime.checkProviderAuth).toHaveBeenCalledTimes(checks + 1)
    expect(words(out.m.q('provider-auth-notice'))).toBe('Signed in.')
    expect(out.m.q('provider-auth-notice').nextElementSibling?.textContent).toContain(
      'Signed in to Codex.',
    )
    // The card has no standing badge of its own now; the sign-in connection's entry says Ready.
    expect(words(out.m.q('connection-status'))).toBe('Ready')
  })

  it('clears the inline failure when a login-change check becomes usable', async () => {
    const out = card()
    await failCheck(out)
    out.auth.value = USABLE
    out.props.loginMoved++
    await settled()
    expect(words(out.m.q('provider-inline-setup'))).not.toContain('Not connected.')
    expect(out.m.all('setup-done')).toHaveLength(0)
    out.m.q('setup-check').click()
    await settled()
    expect(out.m.all('provider-inline-setup')).toHaveLength(0)
    expect(words(out.m.q('connection-status'))).toBe('Ready')
  })

  it('keeps a genuine program failure after the local sign-in becomes usable', async () => {
    const out = card()
    await failCheck(out)
    out.auth.value = USABLE
    out.props.version = {
      ...PROGRAM,
      program: {
        ...PROGRAM.program!,
        standing: 'missing',
        said: 'The fictional program is missing.',
      },
    }
    await settled()
    expect(out.m.all('setup-done')).toHaveLength(0)
    expect(out.m.all('provider-inline-setup')).toHaveLength(0)
    expect(out.m.q('install-missing').textContent).toContain('isn’t installed.')
    expect(out.m.q('install-program').textContent).toContain('Install')
  })

  it('shows the supplied login instruction beside the quoted PowerShell command', async () => {
    const out = card()
    await settled()
    await begin(out.m)
    out.m.q('setup-sign-in').click()
    await settled()
    expect(words(out.m.q('setup-command'))).toBe(COMMAND)
    out.m.q('setup-copy').click()
    await settled()
    expect(out.copied).toEqual([COMMAND])
    expect(words(out.m.q('setup-instructions'))).toBe(INSTRUCTIONS)
    expect(out.runtime.signInProvider).not.toHaveBeenCalled()
  })
})

describe('usage readings and recorded warnings are separate evidence', () => {
  it('calls unread usage unknown and labels empty warning history without claiming allowance', async () => {
    const out = card()
    await settled()
    expect(out.m.all('provider-usage-none')).toHaveLength(0)
    expect(out.m.all('provider-usage')).toHaveLength(0)
    expect(out.m.all('provider-limits-reading')).toHaveLength(0)
    expect(out.m.all('provider-usage-overview')).toHaveLength(0)
    expect(out.m.host.textContent).not.toContain('No limit warnings recorded as of')
  })

  it.each(['unavailable', 'updating', 'unread-rows', 'skipped-ledger', 'no-ledger'] as const)(
    'never treats %s as an empty complete warning history',
    async (failure) => {
      const out = card()
      const display = limits()
      const reading = display.reading!
      out.props.limitsDisplay =
        failure === 'unavailable' || failure === 'updating'
          ? { ...display, status: failure }
          : {
              ...display,
              reading: {
                ...reading,
                walked: {
                  ...reading.walked,
                  ...(failure === 'unread-rows' ? { rowsUnread: 1 } : {}),
                  ...(failure === 'skipped-ledger' ? { ledgersSkipped: 1 } : {}),
                  ...(failure === 'no-ledger' ? { walk: 'no-ledger' as const } : {}),
                },
              },
            }
      await settled()
      expect(out.m.all('provider-limits-reading')).toHaveLength(0)
      expect(words(out.m.q('provider-usage-overview'))).not.toContain('No limit warnings recorded')
      expect(visible(out.m.q('provider-usage-overview'))).toBe(true)
      expect(words(out.m.q('provider-usage-overview'))).toBe(
        failure === 'updating' ? limitsDisplayWords.updating : limitsDisplayWords.unavailable,
      )
      expect(out.m.all('provider-usage-says')).toHaveLength(0)
      expect(out.m.all('provider-usage-reading')).toHaveLength(0)
    },
  )
})
