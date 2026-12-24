import type { RuntimeEvent } from '@brobot2/runtime'
import { expect, it } from 'vitest'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { transcriptMessageForDisplay } from '../src/main/error-presentation'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import {
  normalizeNotification,
  RateLimitWatch,
} from '../../../packages/runtime/src/codex/normalize'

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

const BEFORE = RESETS_AT - 3_600_000

/** An event alone comes an hour before the reset; one with a time comes then. */
function rowsOf(events: readonly (TranscriptEvent | [TranscriptEvent, number])[]): string[] {
  const state = createTranscript()
  for (const said of events) {
    const [event, at] = Array.isArray(said) ? said : [said, BEFORE]
    const row = transcriptMessageForDisplay({ event })
    applyEvent(state, row.event, at, undefined, undefined, undefined, undefined, row.errorFacts)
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

it.each(['completed', 'failed'] as const)('a turn that %s without a limit keeps them', (state) => {
  expect(rowsOf([MAY_STALL('claude'), { type: 'turn', state }])).toHaveLength(2)
})

const NEAR = (window = 'five_hour') =>
  warning('claude', `claude is approaching its rate limit (${window}) — 95% used`, {
    window,
    resetsAt: window === 'five_hour' ? RESETS_AT : RESETS_AT + 6 * 24 * 3_600_000,
  })
const DONE: RuntimeEvent = { type: 'turn', state: 'completed' }
const warningsOf = (events: Parameters<typeof rowsOf>[0]) =>
  rowsOf(events).filter((row) => row.includes('approaching'))
const ASKED: TranscriptEvent = { type: 'user_turn', text: 'Go on.' }

it('a warning from an earlier turn goes once a later request is refused for that limit', () => {
  expect(warningsOf([NEAR(), DONE])).toHaveLength(1)
  expect(warningsOf([NEAR(), DONE, ASKED, ...refusedFor('claude')])).toEqual([])
})

it('a warning of another window stays, in the same turn and from an earlier one', () => {
  const week = NEAR('seven_day')
  const says = [expect.stringContaining('(seven_day)')]
  expect(warningsOf([week, ...refusedFor('claude')])).toEqual(says)
  expect(warningsOf([week, DONE, ASKED, ...refusedFor('claude')])).toEqual(says)
})

it('a warning goes with the next message after its limit has reset, and not before', () => {
  expect(warningsOf([NEAR(), DONE, [ASKED, RESETS_AT - 1]])).toHaveLength(1)
  expect(warningsOf([NEAR(), DONE, [ASKED, RESETS_AT]])).toEqual([])
})

it('a warning goes when the provider says that window is clear, and only that one', () => {
  const clear: RuntimeEvent = {
    type: 'provider_limit_clear',
    window: 'five_hour',
    source: 'rate_limit_event',
  }
  expect(warningsOf([NEAR(), NEAR('seven_day'), DONE, clear])).toEqual([
    expect.stringContaining('(seven_day)'),
  ])
})

/** What Codex sends as its usage grows, read as the app reads it. */
function codexAt(watch: RateLimitWatch, hours: number, week: number, more: object = {}) {
  const [primary, secondary] = [
    { usedPercent: hours, windowDurationMins: 300, resetsAt: RESETS_AT / 1000 },
    { usedPercent: week, windowDurationMins: 10_080, resetsAt: RESETS_AT / 1000 + 6 * 86_400 },
  ]
  const rateLimits = { limitId: 'codex', primary, secondary, ...more }
  return normalizeNotification('account/rateLimits/updated', { rateLimits }, watch).filter(
    (event) => event.type === 'error',
  )
}
const REACHED = { rateLimitReachedType: 'rate_limit_reached' }
const refusedBy = (watch: RateLimitWatch): RuntimeEvent[] => [
  { type: 'error', message: HIT, fatal: false },
  { type: 'turn', state: 'failed', limit: watch.reachedLimit() },
]

it.each([
  ['in the same turn', []],
  ['in an earlier turn', [DONE, ASKED]],
])('Codex: a warning %s goes, though the refusal names the limit another way', (_, between) => {
  const watch = new RateLimitWatch()
  const near = codexAt(watch, 95, 40)
  expect(warningsOf(near)).toHaveLength(1)
  const full = codexAt(watch, 100, 40, REACHED)
  expect(warningsOf([...near, ...between, ...full, ...refusedBy(watch)])).toEqual([])
})

it('Codex: a warning of the week stays when the hours are used up', () => {
  const watch = new RateLimitWatch()
  const week = codexAt(watch, 10, 95)
  const full = codexAt(watch, 100, 95, REACHED)
  expect(warningsOf([...week, ...full, ...refusedBy(watch)])).toEqual([
    expect.stringContaining('7-day window'),
  ])
})

it('Codex: a refusal without a reset time takes the warnings away', () => {
  const watch = new RateLimitWatch()
  const near = codexAt(watch, 100, 40)
  watch.seed({ ordinaryUsageAllowed: false })
  expect(watch.reachedLimit()).not.toHaveProperty('resetsAt')
  expect(warningsOf([...near, ...refusedBy(watch)])).toEqual([])
})
