import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import { afterEach, expect, it, vi } from 'vitest'
import type { Provider, ProviderUsageReading } from '../../src/shared/runtime-ipc'
import { railFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { providerConnectionFixtures } from '../../look/fixtures/providers'
import { unmountAll } from './harness'
import { attributedUsageFixtures, runningSignInFixtures } from './provider-launch.fixture'
import { usageCards } from './usage-cards'

const NOW = Date.UTC(2026, 10, 28, 12)
const HOUR = 3_600_000

afterEach(() => {
  railFacts().update({ runningConversations: null })
  unmountAll()
  vi.restoreAllMocks()
  delete (window as { api?: unknown }).api
})

async function show(provider: Provider, usedPercent: number | null, resetsAt: number | null) {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  const row: ProviderUsageReading = {
    window: provider === 'claude' ? 'five_hour' : 'a 5-hour window',
    usedPercent,
    resetsAt,
    at: NOW - 3 * HOUR,
    period: { word: '5-hour', durationMs: 5 * HOUR, bucket: false, bucketName: null },
  }
  // The title says the usage of the sign-ins that have an agent running, so each has one.
  railFacts().update({ runningConversations: runningSignInFixtures() })
  ;(window as { api?: unknown }).api = {
    runtime: {
      providerCatalogue: async () => PROVIDER_DESCRIPTORS,
      providerConnections: async () => providerConnectionFixtures(),
      providerUsage: async () =>
        attributedUsageFixtures({ claude: [], codex: [], [provider]: [row] }),
      onProvidersChanged: () => () => {},
    },
  }
  return usageCards()
}

it.each(['claude', 'codex'] as const)(
  '%s keeps a current, zero and missing amount distinct',
  async (provider) => {
    const current = await show(provider, 95, NOW + HOUR)
    expect(current.q('app-usage').title).toContain('5-hour usage: 95% used')
    expect(current.q(`shelf-usage-${provider}-5h`).textContent).toContain('95% · resets in 1 h')
    current.unmount()
    const zero = await show(provider, 0, NOW + HOUR)
    expect(zero.q('app-usage').title).toContain('5-hour usage: 0% used')
    expect(zero.q(`shelf-usage-${provider}-5h`).textContent).toContain('0% · resets in 1 h')
    zero.unmount()
    const unknown = await show(provider, null, NOW + HOUR)
    expect(unknown.q('app-usage').title).toContain('5-hour usage: unknown')
    expect(unknown.q(`shelf-usage-${provider}-5h`).textContent).toContain('Amount not said')
  },
)

it.each(['claude', 'codex'] as const)(
  '%s does not put an expired amount in the title bar as current usage',
  async (provider) => {
    const mounted = await show(provider, 95, NOW - 2 * HOUR)
    expect(mounted.q(`shelf-usage-${provider}-5h`).textContent).toContain('was 95% · reset 2 h ago')
    expect(mounted.q('app-usage').textContent).not.toContain('95%')
  },
)

it.each(['claude', 'codex'] as const)(
  '%s does not describe an expired amount as currently used on hover or to a screen reader',
  async (provider) => {
    const mounted = await show(provider, 95, NOW - 2 * HOUR)
    const line = mounted.q('app-usage')
    expect(mounted.q(`shelf-usage-${provider}-5h`).getAttribute('aria-label')).toContain('was 95%')
    expect(line.title).toBe(line.getAttribute('aria-label'))
    expect(line.title).not.toContain('5-hour usage: 95% used')
  },
)
