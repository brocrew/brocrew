import type { RuntimeEvent } from '@brobot2/runtime'
import { expect, it } from 'vitest'
import { transcriptMessageForDisplay } from '../src/main/error-presentation'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'

/** A warning of a usage limit is untrue once the request it warned of is refused for that limit. */

const RESETS_AT = Date.UTC(2026, 11, 24, 19, 31)
type Provider = 'claude' | 'codex'
type Warned = NonNullable<Extract<RuntimeEvent, { type: 'error' }>['providerLimit']>

const warning = (provider: Provider, message: string, of: Partial<Warned>): RuntimeEvent => ({
  type: 'error',
  message,
  fatal: false,
  providerLimit: {
    provider,
    window: 'five_hour',
    standing: 'about-to-stop',
    resetsAt: RESETS_AT,
    usedPercent: null,
    ...of,
  },
})
const MAY_STALL = (provider: Provider) =>
  warning(provider, `${provider} is rate-limited — the turn may stall until it resets`, {
    standing: 'stopped',
  })
const FULL = (provider: Provider) =>
  warning(provider, `${provider} is approaching its rate limit — 100% used`, {
    window: '',
    usedPercent: 100,
  })
const THE_WEEK = (provider: Provider) =>
  warning(provider, `${provider} is approaching its rate limit (seven_day) — 92% used`, {
    window: 'seven_day',
    usedPercent: 92,
  })

function rowsOf(events: readonly RuntimeEvent[]): string[] {
  const state = createTranscript()
  for (const event of events) {
    const row = transcriptMessageForDisplay({ event })
    applyEvent(
      state,
      row.event,
      RESETS_AT - 3_600_000,
      undefined,
      undefined,
      undefined,
      undefined,
      row.errorFacts,
    )
  }
  return state.items.flatMap((item) => (item.kind === 'notice' ? [item.text] : []))
}
const HIT = 'Fictional: you have hit your limit.'
const refusedFor = (provider: Provider): RuntimeEvent[] => [
  { type: 'error', message: HIT, fatal: false },
  {
    type: 'turn',
    state: 'failed',
    limit: { provider, window: 'five_hour', resetsAt: RESETS_AT },
  },
]

it.each([
  ['claude', 'may stall', MAY_STALL],
  ['codex', 'approaching, at 100%', FULL],
] as const)('%s: "%s" goes once the request is refused', (provider, _, warned) => {
  const rows = rowsOf([warned(provider), ...refusedFor(provider)])
  expect(rows).toHaveLength(2)
  expect(rows[0]).toBe(HIT)
  expect(rows[1]).toMatch(/usage limit was reached; it resets at /)
})

it('a warning of another limit stays: it is still true', () => {
  const rows = rowsOf([THE_WEEK('claude'), MAY_STALL('claude'), ...refusedFor('claude')])
  expect(rows).toHaveLength(3)
  expect(rows[0]).toContain('seven_day')
})

it.each(['completed', 'failed'] as const)('a turn that %s without a limit keeps them', (state) => {
  expect(rowsOf([MAY_STALL('claude'), { type: 'turn', state }])).toHaveLength(2)
})
