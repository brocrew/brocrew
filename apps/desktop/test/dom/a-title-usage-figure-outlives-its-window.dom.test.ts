import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import { afterEach, expect, it, vi } from 'vitest'
import type { Provider, ProviderUsageReading } from '../../src/shared/runtime-ipc'
import { railFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { providerConnectionFixtures } from '../../look/fixtures/providers'
import { unmountAll } from './harness'
import { attributedUsageFixtures, runningSignInFixtures } from './provider-launch.fixture'
import { openCard, usageCards, usagePills, windowsIn, words } from './usage-cards'

const NOW = Date.UTC(2026, 10, 28, 12)
const HOUR = 3_600_000

afterEach(() => {
  railFacts().update({ runningConversations: null })
  unmountAll()
  vi.restoreAllMocks()
  delete (window as { api?: unknown }).api
})

async function show(
  provider: Provider,
  usedPercent: number | null,
  resetsAt: number | null,
  working = false,
) {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  const row: ProviderUsageReading = {
    window: provider === 'claude' ? 'five_hour' : 'a 5-hour window',
    usedPercent,
    resetsAt,
    at: NOW - 3 * HOUR,
    period: { word: '5-hour', durationMs: 5 * HOUR, bucket: false, bucketName: null },
  }
  // The title says the usage of the sign-ins that have an agent running, so each has one.
  const running = runningSignInFixtures()
  railFacts().update({
    runningConversations: working
      ? running.map((row) => ({ ...row, state: { is: 'active' as const } }))
      : running,
  })
  ;(window as { api?: unknown }).api = {
    runtime: {
      providerCatalogue: async () => PROVIDER_DESCRIPTORS,
      providerConnections: async () => providerConnectionFixtures(),
      providerUsage: async () =>
        attributedUsageFixtures({ claude: [], codex: [], opencode: [], [provider]: [row] }),
      onProvidersChanged: () => () => {},
    },
  }
  const mounted = await usageCards()
  await openCard(mounted, provider)
  return mounted
}

/** The one window the provider's open card draws. */
function theWindow(m: Awaited<ReturnType<typeof show>>, provider: Provider): HTMLElement {
  const drawn = windowsIn(m.q(`usage-card-${provider}`))
  expect(drawn).toHaveLength(1)
  return drawn[0]!
}

it.each(['claude', 'codex'] as const)(
  '%s keeps a current, zero and missing amount distinct',
  async (provider) => {
    const current = await show(provider, 95, NOW + HOUR)
    expect(current.q('app-usage').title).toContain('5-hour usage: 95% used')
    expect(words(theWindow(current, provider))).toContain('5-hour 95% used · resets in 1 h')
    current.unmount()
    const zero = await show(provider, 0, NOW + HOUR)
    expect(zero.q('app-usage').title).toContain('5-hour usage: 0% used')
    expect(words(theWindow(zero, provider))).toContain('5-hour 0% used · resets in 1 h')
    zero.unmount()
    const unknown = await show(provider, null, NOW + HOUR)
    expect(unknown.q('app-usage').title).toContain('5-hour usage: unknown')
    expect(words(theWindow(unknown, provider))).toContain(
      '5-hour limit: how much is used isn’t said; it resets in 1 h.',
    )
    expect(theWindow(unknown, provider).querySelector('meter:not(.time-meter)')).toBeNull()
  },
)

it.each(['claude', 'codex'] as const)(
  '%s does not put an expired amount in the title bar as current usage',
  async (provider) => {
    const mounted = await show(provider, 95, NOW - 2 * HOUR, true)
    expect(words(theWindow(mounted, provider))).toContain(
      '5-hour limit: was 95% used; it reset 2 h ago.',
    )
    const pill = usagePills(mounted).find((one) => one.dataset['cy'] === `usage-pill-${provider}`)!
    expect(words(pill)).toContain('was 95%')
    expect(words(pill).replaceAll('was 95%', '')).not.toContain('95%')
  },
)

it.each(['claude', 'codex'] as const)(
  '%s does not describe an expired amount as currently used on hover or to a screen reader',
  async (provider) => {
    const mounted = await show(provider, 95, NOW - 2 * HOUR)
    const line = mounted.q('app-usage')
    expect(theWindow(mounted, provider).getAttribute('aria-label')).toContain('was 95%')
    expect(line.title).toBe(line.getAttribute('aria-label'))
    expect(line.title).not.toContain('5-hour usage: 95% used')
  },
)
