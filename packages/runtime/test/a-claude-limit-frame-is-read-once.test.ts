import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { describe, expect, it } from 'vitest'
import { normalizeMessage } from '../src/claude/normalize'

/**
 * One rate-limit frame gives its events in a fixed order: the throttle, the clear or the raw
 * fallback first, then the usage reading when the record carries one. These pin that whole array
 * for each kind of record, so how the frame is read can change without the events changing.
 */

function frame(info: unknown): SDKMessage {
  return {
    type: 'rate_limit_event',
    rate_limit_info: info,
    session_id: 's',
  } as unknown as SDKMessage
}

describe('a Claude rate-limit frame gives the same ordered events', () => {
  it('allowed: the clear, then the reading', () => {
    expect(
      normalizeMessage(
        frame({ status: 'allowed', rateLimitType: 'five_hour', utilization: 0.42, resetsAt: 1000 }),
      ),
    ).toEqual([
      { type: 'provider_limit_clear', window: 'five_hour', source: 'rate_limit_event' },
      {
        type: 'provider_usage',
        readings: [{ window: 'five_hour', usedPercent: 42, resetsAt: 1_000_000 }],
      },
    ])
  })

  it('allowed with no window name and no numbers: the clear alone, with an empty window', () => {
    expect(normalizeMessage(frame({ status: 'allowed' }))).toEqual([
      { type: 'provider_limit_clear', window: '', source: 'rate_limit_event' },
    ])
  })

  it('a warning: the words with the percentage and the reset, then the reading', () => {
    expect(
      normalizeMessage(
        frame({
          status: 'allowed_warning',
          rateLimitType: 'seven_day',
          utilization: 0.81,
          resetsAt: 2000,
        }),
      ),
    ).toEqual([
      {
        type: 'error',
        message:
          'claude is approaching its rate limit (seven_day) — 81% used; resets 1970-01-01T00:33:20.000Z',
        fatal: false,
        providerLimit: {
          provider: 'claude',
          window: 'seven_day',
          standing: 'about-to-stop',
          resetsAt: 2_000_000,
          usedPercent: 81,
        },
      },
      {
        type: 'provider_usage',
        readings: [{ window: 'seven_day', usedPercent: 81, resetsAt: 2_000_000 }],
      },
    ])
  })

  it('rejected: the stall words, then the reading', () => {
    expect(
      normalizeMessage(
        frame({ status: 'rejected', rateLimitType: 'five_hour', utilization: 1, resetsAt: 3600 }),
      ),
    ).toEqual([
      {
        type: 'error',
        message:
          'claude is rate-limited (five_hour) — the turn may stall until it resets; resets 1970-01-01T01:00:00.000Z',
        fatal: false,
        providerLimit: {
          provider: 'claude',
          window: 'five_hour',
          standing: 'stopped',
          resetsAt: 3_600_000,
          usedPercent: null,
        },
      },
      {
        type: 'provider_usage',
        readings: [{ window: 'five_hour', usedPercent: 100, resetsAt: 3_600_000 }],
      },
    ])
  })

  it('an unfamiliar status with a valid reading: the raw fallback AND the reading, in that order', () => {
    const events = normalizeMessage(
      frame({ status: 'something_new', rateLimitType: 'five_hour', utilization: 0.5 }),
    )
    expect(events).toHaveLength(2)
    expect(events[0]).toMatchObject({ type: 'unknown', category: 'lifecycle' })
    expect(events[1]).toEqual({
      type: 'provider_usage',
      readings: [{ window: 'five_hour', usedPercent: 50, resetsAt: null }],
    })
  })

  it('the named window first, then the unified windows, and non-record windows are skipped', () => {
    expect(
      normalizeMessage(
        frame({
          status: 'allowed',
          rateLimitType: 'five_hour',
          utilization: 0.1,
          unifiedWindows: { seven_day: { utilization: 0.25, resetsAt: 50 }, broken: 'x' },
        }),
      ),
    ).toEqual([
      { type: 'provider_limit_clear', window: 'five_hour', source: 'rate_limit_event' },
      {
        type: 'provider_usage',
        readings: [
          { window: 'five_hour', usedPercent: 10, resetsAt: null },
          { window: 'seven_day', usedPercent: 25, resetsAt: 50_000 },
        ],
      },
    ])
  })

  it('missing or malformed info: the raw fallback alone', () => {
    for (const info of [undefined, null, 'oops', 7, ['status']]) {
      const events = normalizeMessage(frame(info))
      expect(events, JSON.stringify(info)).toHaveLength(1)
      expect(events[0]).toMatchObject({ type: 'unknown', category: 'lifecycle' })
    }
  })
})
