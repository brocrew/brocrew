import { describe, expect, it } from 'vitest'
import type { RuntimeEvent } from '../src/events'
import type { CodexTransport } from '../src/codex/codex-transport'
import { normalizeNotification, RateLimitWatch } from '../src/codex/normalize'
import { seedRateLimitBaseline } from '../src/codex/runtime-parts/initial-observations'

/**
 * A Codex limit notice carries the same typed fact a Claude one does: which window, whether work
 * stopped or is about to, when it resets and the figure the words state. These pin that fact beside
 * the unchanged words for each kind of notice, from a rolling frame and from the baseline read, so
 * the readers can take the fact instead of reading it back out of the sentence.
 */

/** 1 January 2100 in epoch seconds, so no fixture's window has reset by the time it is read. */
const RESET_S = 4_102_444_800
const RESET_MS = RESET_S * 1000
const RESETS = '; resets 2100-01-01T00:00:00.000Z'

const rolling = (rateLimits: unknown, watch?: RateLimitWatch): RuntimeEvent[] =>
  normalizeNotification('account/rateLimits/updated', { rateLimits }, watch)

const notices = (events: RuntimeEvent[]): RuntimeEvent[] =>
  events.filter((event) => event.type === 'error')

describe('a Codex limit notice carries its typed fact beside the same words', () => {
  it('an approach: the figure the words state, and the window they name', () => {
    expect(
      rolling({
        primary: { usedPercent: 92.4, windowDurationMins: 300, resetsAt: RESET_S },
        secondary: { usedPercent: 10, windowDurationMins: 10080, resetsAt: RESET_S },
      }),
    ).toEqual([
      {
        type: 'error',
        message: `codex is approaching its rate limit — 92% of a 5-hour window used${RESETS}`,
        fatal: false,
        providerLimit: {
          provider: 'codex',
          window: 'a 5-hour window',
          standing: 'about-to-stop',
          resetsAt: RESET_MS,
          usedPercent: 92,
        },
      },
      {
        type: 'provider_usage',
        readings: [
          { window: 'a 5-hour window', usedPercent: 92.4, resetsAt: RESET_MS },
          { window: 'a 7-day window', usedPercent: 10, resetsAt: RESET_MS },
        ],
      },
    ])
  })

  it('a wall: stopped, with no figure', () => {
    expect(
      notices(
        rolling(
          {
            limitId: 'codex',
            rateLimitReachedType: 'rate_limit_reached',
            primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: RESET_S },
          },
          new RateLimitWatch(),
        ),
      ),
    ).toEqual([
      {
        type: 'error',
        message: `codex is rate-limited (rate_limit_reached) — the turn may stall until it resets${RESETS}`,
        fatal: false,
        providerLimit: {
          provider: 'codex',
          window: 'rate_limit_reached',
          standing: 'stopped',
          resetsAt: RESET_MS,
          usedPercent: null,
        },
      },
    ])
  })

  it('spend control: stopped, under the window key a text-only row gets', () => {
    expect(
      notices(
        rolling({ spendControlReached: true, primary: { usedPercent: 40, resetsAt: RESET_S } }),
      ),
    ).toEqual([
      {
        type: 'error',
        message: `codex has reached its spend control — the turn may stall until it resets${RESETS}`,
        fatal: false,
        providerLimit: {
          provider: 'codex',
          window: '',
          standing: 'stopped',
          resetsAt: RESET_MS,
          usedPercent: null,
        },
      },
    ])
  })

  it('a bucket that is not the main one names itself, in the words and in the window', () => {
    const watch = new RateLimitWatch()
    const codex = { limitId: 'codex', primary: { usedPercent: 10, resetsAt: RESET_S } }
    const spark = {
      limitId: 'codex_spark',
      limitName: 'GPT-5.3-Codex-Spark',
      primary: { usedPercent: 10, resetsAt: RESET_S },
    }
    watch.seed({ rateLimits: codex, rateLimitsByLimitId: { codex, codex_spark: spark } })
    expect(
      notices(
        rolling(
          {
            ...spark,
            rateLimitReachedType: 'rate_limit_reached',
            primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: RESET_S },
          },
          watch,
        ),
      ),
    ).toEqual([
      {
        type: 'error',
        message:
          'codex is rate-limited (rate_limit_reached) on the GPT-5.3-Codex-Spark limit — the turn ' +
          `may stall until it resets${RESETS}`,
        fatal: false,
        providerLimit: {
          provider: 'codex',
          window: 'rate_limit_reached GPT-5.3-Codex-Spark',
          standing: 'stopped',
          resetsAt: RESET_MS,
          usedPercent: null,
        },
      },
    ])
  })

  it('the baseline read: a wall Codex says has no reset is stopped with no reset', async () => {
    const events: RuntimeEvent[] = []
    const transport = {
      request: async () => ({
        rateLimits: {
          limitId: 'codex',
          primary: { usedPercent: 50, windowDurationMins: 300, resetsAt: RESET_S },
        },
        ordinaryUsageAllowed: false,
      }),
    } as unknown as CodexTransport
    seedRateLimitBaseline(transport, new RateLimitWatch(), (event) => events.push(event))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(notices(events)).toEqual([
      {
        type: 'error',
        message:
          'codex is rate-limited (included usage not allowed) — turns may stall until codex says ' +
          'usage is allowed again',
        fatal: false,
        providerLimit: {
          provider: 'codex',
          window: 'included usage not allowed',
          standing: 'stopped',
          resetsAt: null,
          usedPercent: null,
        },
      },
    ])
  })

  it('a routine frame says nothing and carries no fact', () => {
    expect(
      notices(
        rolling({ primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: RESET_S } }),
      ),
    ).toEqual([])
  })
})
