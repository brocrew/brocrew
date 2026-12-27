import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import type { Provider } from '@brobot2/shared'
import type { ProviderCondition } from '../src/shared/provider-limit'
import type { ListedConversation } from '../src/renderer/src/lib/conversation-list'
import { useConnectionUsage } from '../src/renderer/src/composables/useConnectionUsage'
import { usageSays, usageTitle } from '../src/renderer/src/lib/usage-limit'
import {
  providerLimitDisplay,
  messageLimitDisplay,
} from '../src/renderer/src/lib/provider-limit-status'
import { theirConversations } from '../src/renderer/src/lib/team-roster'
import { limitsDisplayWords } from '../src/renderer/src/lib/limits-display'

vi.mock('../src/renderer/src/composables/useMinuteClock', () => ({
  useMinuteClock: () => ({ value: Date.UTC(2026, 10, 11, 12) }),
}))
vi.mock('../src/renderer/src/composables/useProviderUsage', () => ({
  useProviderUsage: () => ({
    value: {
      claude: [
        {
          connectionId: 'claude:sign-in',
          window: 'opaque-window',
          usedPercent: 73,
          at: Date.UTC(2026, 10, 11, 12),
          resetsAt: Date.UTC(2026, 10, 11, 14),
          period: { word: '5-hour', durationMs: 18_000_000, bucket: false, bucketName: null },
        },
      ],
      codex: [],
    },
  }),
}))
vi.mock('../src/renderer/src/composables/useKeptOnThePreviousAccount', () => ({
  useKeptOnThePreviousAccount: () => ({ value: [] }),
}))
vi.mock('../src/renderer/src/composables/useWhoCalledWhom', () => ({
  useWhoCalledWhom: () => ({
    forest: { value: null },
    processMemory: { value: new Map() },
    memoryUnmeasured: { value: null },
    runningConversations: {
      value: [
        { provider: 'claude', connectionId: 'claude:sign-in', state: { is: 'active' } },
        { provider: 'codex', connectionId: 'codex:sign-in', state: { is: 'idle' } },
      ],
    },
  }),
}))

type Names = Readonly<Partial<Record<Provider, string>>>
const names: Names = { claude: 'Fern', codex: 'Birch' }
const opposite: Names = { claude: 'Birch', codex: 'Fern' }
const NOW = Date.UTC(2026, 10, 11, 12)
const RESET = NOW + 2 * 3_600_000
const condition: ProviderCondition = {
  key: 'opaque',
  provider: 'claude',
  standing: 'about-to-stop',
  says: 'Opaque native sentence.',
  said: ['raw retained line'],
  resetsAt: RESET,
  recordedAt: NOW,
  meaning: [{ word: '5-hour', used: 73, untimed: false }],
}
const current = {
  providerBlockStatus: 'current',
  providerBlock: { provider: 'claude', resetsAt: RESET },
} as const
const queued = {
  id: 'fictional-held',
  kind: 'notice',
  text: 'Keep exact',
  since: NOW,
  holdReasonStatus: 'current',
  holdReason: { is: 'provider-limit', provider: 'claude', resetsAt: RESET },
} as const

afterEach(() => vi.useRealTimers())

it('changes only the supplied name in an app-authored usage sentence', () => {
  const before = JSON.stringify(condition)
  expect(usageSays(condition, NOW, names)).toBe(
    'Fern is near its 5-hour limit (73% used); it resets in 2 h.',
  )
  expect(usageSays(condition, NOW, opposite)).toBe(
    'Birch is near its 5-hour limit (73% used); it resets in 2 h.',
  )
  expect(usageTitle(condition)).toContain('raw retained line')
  expect(JSON.stringify(condition)).toBe(before)
  expect(usageSays({ ...condition, meaning: undefined }, NOW, names)).toBe(condition.says)
})

it('uses supplied names for every current stop and held-message label without changing facts', () => {
  const before = JSON.stringify({ current, queued })
  for (const [context, label] of [
    [names, 'Fern'],
    [opposite, 'Birch'],
  ] as const) {
    const stop = providerLimitDisplay(current, { is: 'idle' }, NOW, context)
    expect(stop?.word).toBe(`Stopped: ${label}’s limit · resets in 2 h`)
    expect(stop?.short).toBe(`${label} limit`)
    expect(stop?.detail).toContain(`Stopped: ${label}’s limit`)
    const held = messageLimitDisplay(queued, NOW, context)
    expect(held?.word).toBe(`not sent · waiting for ${label}’s limit to reset · resets in 2 h`)
    expect(held?.short).toBe(`not sent · ${label} limit`)
    expect(held?.heldWord).toBe(`waiting for ${label}’s limit to reset · resets in 2 h`)
    expect(held?.heldShort).toBe(`${label} limit`)
    expect(held?.detail).toContain(`waiting for ${label}’s limit to reset`)
    expect(providerLimitDisplay(current, { is: 'active' }, NOW, context)).toBeNull()
  }
  expect(JSON.stringify({ current, queued })).toBe(before)
})

it('names dated history and rail summaries from the same explicit context', () => {
  const block = { provider: 'claude', resetsAt: RESET, asOf: NOW, displayUntil: RESET } as const
  const facts = { providerBlockStatus: 'unavailable', providerBlockLastKnown: block } as const
  expect(limitsDisplayWords.rail(['claude', 'codex'], names)).toBe('Fern limit · Birch limit')
  expect(limitsDisplayWords.rail(['claude', 'codex'], opposite)).toBe('Birch limit · Fern limit')
  const history = limitsDisplayWords.lastKnown(block, names)
  expect(history).toMatch(/^Last known: stopped at Fern’s limit · as of /)
  const shown = providerLimitDisplay(facts, { is: 'idle' }, NOW + 1, names)
  expect(shown?.history).toBe(history)
  expect(shown?.word).toBe('Current limit status unavailable')
  expect(providerLimitDisplay(facts, { is: 'idle' }, RESET, names)).not.toHaveProperty('history')
  expect(providerLimitDisplay(facts, { is: 'idle' }, NOW - 1, names)).not.toHaveProperty('history')
})

it('keeps Team rows tied to their facts while names come from each current caller', () => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  const listed: ListedConversation[] = [
    {
      ...current,
      sessionId: 'fictional',
      provider: 'claude',
      label: 'Ada',
      identity: 'ada',
      place: 'folder',
      state: { is: 'idle' },
      named: null,
      inAnotherWindow: false,
      updatedAt: NOW,
    },
  ]
  const before = JSON.stringify(listed)
  const fern = theirConversations(listed, 'ada', new Set(), names)
  const birch = theirConversations(listed, 'ada', new Set(), opposite)
  expect(fern?.[0]?.word).toBe('Fern limit')
  expect(birch?.[0]?.word).toBe('Birch limit')
  expect(
    fern?.map(({ conversation, standing, action, place }) => ({
      conversation,
      standing,
      action,
      place,
    })),
  ).toEqual(
    birch?.map(({ conversation, standing, action, place }) => ({
      conversation,
      standing,
      action,
      place,
    })),
  )
  expect(JSON.stringify(listed)).toBe(before)
  expect(theirConversations(null, 'ada', new Set(), names)).toBeNull()
  expect(theirConversations([], 'ada', new Set(), names)).toEqual([])
})

it('relabels each connection’s words and the description when only current names change', () => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  const selected = shallowRef<Names>(names)
  const scope = effectScope()
  const usage = scope.run(() => useConnectionUsage(() => selected.value))!
  try {
    const claude = () => usage.groups.value.find((group) => group.provider === 'claude')!
    const first = claude()
    expect(first.words).toContain('Fern · unnamed connection: 1 working')
    expect(first.words).toContain('Fern · unnamed connection 5-hour usage: 73% used')
    expect(usage.description.value).toContain('Birch · unnamed connection usage: unknown')
    expect(usage.description.value).toContain('1 working of 2 agents open')
    selected.value = opposite
    const next = claude()
    expect(next.words).toContain('Birch · unnamed connection 5-hour usage: 73% used')
    expect(usage.description.value).toContain('Fern · unnamed connection usage: unknown')
    expect(next.windows).toEqual(first.windows)
  } finally {
    scope.stop()
  }
})

it('uses generic provider wording for an explicit unread context, with no native or opaque fallback', () => {
  expect(usageSays(condition, NOW, {})).toMatch(/^This provider is near /)
  expect(providerLimitDisplay(current, { is: 'idle' }, NOW, {})?.word).toMatch(
    /^Stopped: the provider’s limit/,
  )
  expect(messageLimitDisplay(queued, NOW, {})?.word).toMatch(
    /^not sent · waiting for the provider’s limit/,
  )
  expect(limitsDisplayWords.rail(['claude'], {})).toBe('Provider limit')
  expect(
    limitsDisplayWords.lastKnown(
      { provider: 'claude', resetsAt: null, asOf: NOW, displayUntil: NOW + 5 * 60_000 },
      {},
    ),
  ).toMatch(/^Last known: stopped at the provider’s limit/)
})
