import { afterEach, expect, it, vi } from 'vitest'
import { settleTicks } from '../helpers/test-timing'
import { nextTick } from 'vue'
import { providerDescriptor } from '@brobot2/shared'
import type { ProviderSetup, RuntimeBridge } from '../../src/shared/runtime-ipc'
import { desktopClient } from '../lib/desktop-client'
import { forgetProfileSignIns } from '../../src/renderer/src/composables/useProfileSignIn'
import ProvidersScreen from '../../src/renderer/src/components/ProvidersScreen.vue'
import ProviderSetupAtLaunch from '../../src/renderer/src/components/ProviderSetupAtLaunch.vue'
import { providersBridge } from '../../look/fixtures/providers'
import { unmountAll } from './harness'
import { mountProviderReadSurface as surface } from './provider-read-surface'

const observed = vi.hoisted(() => ({ facts: vi.fn() }))
vi.mock('../../src/renderer/src/lib/provider-setup-steps', async (original) => {
  const actual = await original<typeof import('../../src/renderer/src/lib/provider-setup-steps')>()
  return {
    ...actual,
    isReady: (facts: Parameters<typeof actual.isReady>[0]) => {
      observed.facts(facts)
      return actual.isReady(facts)
    },
  }
})

type Guide = Awaited<ReturnType<RuntimeBridge['providerSetup']>>
const guide = (name: string): ProviderSetup => ({
  tool: `${name} Tool`,
  install: { command: `${name.toLowerCase()} install`, docs: 'https://example.invalid/install' },
  signInCommand: `${name.toLowerCase()} login`,
  signInInstructions: `${name} supplied sign-in instructions.`,
  platform: 'macOS',
  shell: 'Terminal',
})
const fern = guide('Fern')
const cedar = guide('Cedar')
const selected: Guide = { claude: fern, codex: null, opencode: null }
const caps = {
  claude: providerDescriptor('claude').capabilities,
  codex: providerDescriptor('codex').capabilities,
}
const settle = (): Promise<void> =>
  settleTicks(nextTick, { rounds: 6, timerMs: 0, tickFirst: true })
function fixture() {
  providersBridge()
  const raw = window.api.runtime
  const ambient = vi.spyOn(raw, 'providerSetup').mockResolvedValue({
    claude: guide('Ambient'),
    codex: null,
    opencode: null,
  })
  // The launch choices are judged on the same missing sign-in the card is told.
  vi.spyOn(raw, 'checkProviderAuth').mockResolvedValue({
    state: 'absent',
    reason: 'Fern supplied missing login.',
  })
  const api = {
    ...desktopClient(
      () => raw,
      () => undefined,
    ),
    providerCatalogue: async () => [{ ...providerDescriptor('claude'), displayName: 'Fern' }],
    providerVersions: async () => ({
      ...(await raw.providerVersions()),
      opencode: {
        version: null,
        reason: 'OpenCode is not installed.',
        program: {
          standing: 'missing' as const,
          from: null,
          path: null,
          version: null,
          tested: null,
          said: 'OpenCode is not installed.',
          help: null,
          update: null,
          others: [],
          updatedFrom: null,
        },
      },
    }),
    providerSetup: vi.fn<RuntimeBridge['providerSetup']>(async function (this: object) {
      expect(this).toBe(api)
      return selected
    }),
    apiKeyStatus: vi.fn<RuntimeBridge['apiKeyStatus']>(async ({ provider }) => ({
      provider,
      set: false,
      setAt: null,
      inUse: false,
    })),
    checkProviderAuth: vi.fn<RuntimeBridge['checkProviderAuth']>(async () => ({
      state: 'absent',
      reason: 'Fern supplied missing login.',
    })),
  }
  return { api, ambient }
}

const screenProps = () => ({
  capabilities: caps,
  warnings: null,
  clock: Date.now(),
  setupProvider: 'claude',
})
afterEach(() => {
  unmountAll()
  forgetProfileSignIns()
  observed.facts.mockClear()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'api')
})

it('the real Providers screen displays selected tool, command and supplied instructions rather than ambient guidance', async () => {
  const out = fixture()
  const m = surface(ProvidersScreen, out.api, screenProps())
  await settle()
  expect(out.api.providerSetup).toHaveBeenCalledExactlyOnceWith()
  expect(out.ambient).not.toHaveBeenCalled()
  m.q('setup-sign-in').click()
  await settle()
  expect(m.q('setup-command').textContent).toBe(fern.signInCommand)
  expect(m.q('setup-instructions').textContent?.trim()).toBe(fern.signInInstructions)
  m.q('provider-inline-setup').querySelector<HTMLButtonElement>('.setup-heading > button')!.click()
  await settle()
  expect(m.host.querySelector('[data-cy="provider-inline-setup"]')).toBeNull()
  expect(m.q('provider-card').textContent).not.toContain('Ambient')
})

it('the real launch caller retains selected native facts and native null entries', async () => {
  const out = fixture()
  const open = vi.fn()
  surface(ProviderSetupAtLaunch, out.api, { onOpenProviders: open })
  await settle()
  expect(out.api.providerSetup).toHaveBeenCalledExactlyOnceWith()
  expect(out.ambient).not.toHaveBeenCalled()
  const facts = observed.facts.mock.calls.map(([one]) => one)
  expect(facts.some((one) => one.setup === fern)).toBe(true)
  expect(facts.some((one) => one.setup === null)).toBe(true)
  expect(open).toHaveBeenCalledExactlyOnceWith()
})

it.each(['null', 'error'] as const)(
  'launch guidance %s settles the existing decision without a raw fallback',
  async (kind) => {
    const out = fixture()
    if (kind === 'null')
      out.api.providerSetup.mockResolvedValue({ claude: null, codex: null, opencode: null })
    else out.api.providerSetup.mockRejectedValue(new Error('Selected guide unavailable'))
    const open = vi.fn()
    surface(ProviderSetupAtLaunch, out.api, { onOpenProviders: open })
    await settle()
    expect(out.api.providerSetup).toHaveBeenCalledExactlyOnceWith()
    expect(out.ambient).not.toHaveBeenCalled()
    const facts = observed.facts.mock.calls.map(([one]) => one)
    expect(facts.some((one) => one.setup === (kind === 'null' ? null : undefined))).toBe(true)
    expect(open).toHaveBeenCalledExactlyOnceWith()
  },
)

it('a later Screen guide wins and a rejected reread keeps that last successful answer', async () => {
  const out = fixture()
  let focused = true
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
  let finish!: (value: Guide) => void
  out.api.providerSetup.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  const m = surface(ProvidersScreen, out.api, screenProps())
  await settle()
  expect(out.api.providerSetup).toHaveBeenCalledTimes(1)
  const refocus = async () => {
    focused = false
    window.dispatchEvent(new Event('blur'))
    focused = true
    window.dispatchEvent(new Event('focus'))
    await settle()
  }
  out.api.providerSetup.mockResolvedValueOnce({ claude: cedar, codex: null, opencode: null })
  await refocus()
  expect(out.api.providerSetup).toHaveBeenCalledTimes(2)
  m.q('setup-sign-in').click()
  await settle()
  expect(m.q('setup-command').textContent).toBe(cedar.signInCommand)
  finish(selected)
  await settle()
  expect(m.q('setup-command').textContent).toBe(cedar.signInCommand)
  out.api.providerSetup.mockRejectedValueOnce(new Error('Selected later read refused'))
  await refocus()
  expect(out.api.providerSetup).toHaveBeenCalledTimes(3)
  expect(m.q('setup-command').textContent).toBe(cedar.signInCommand)
  expect(out.ambient).not.toHaveBeenCalled()
})

it.each(['null', 'error'] as const)(
  'Screen guidance %s stays unavailable without borrowing ambient words',
  async (kind) => {
    const out = fixture()
    if (kind === 'null')
      out.api.providerSetup.mockResolvedValue({ claude: null, codex: null, opencode: null })
    else out.api.providerSetup.mockRejectedValue(new Error('Selected guide unavailable'))
    const m = surface(ProvidersScreen, out.api, screenProps())
    await settle()
    expect(out.api.providerSetup).toHaveBeenCalledExactlyOnceWith()
    expect(out.ambient).not.toHaveBeenCalled()
    expect(m.all('setup-command')).toHaveLength(0)
    expect(m.q('provider-card').textContent).not.toContain('Ambient')
  },
)
