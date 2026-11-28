import { describe, expect, it } from 'vitest'
import { limitsOfTheAccountInUse } from '../src/main/providers/limits-in-use'
import {
  foldProviderLimits,
  providerConditions,
  readProviderLimit,
  type ProviderLimitSeen,
} from '../src/shared/provider-limit'

/**
 * Two of a person's agents can run on two sign-ins of one provider, and the limits read keeps each
 * sign-in's walls apart. The band's sentence about that provider must not say work has stopped and
 * name, as when it comes back, the reset of a sign-in that has not stopped.
 */

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0)
const HOUR = 3_600_000
const DAY = 24 * HOUR
const iso = (at: number): string => new Date(at).toISOString()

function wall(said: string, account?: string): ProviderLimitSeen {
  const read = readProviderLimit(said, NOW - HOUR)
  expect(read, `not recognised as a wall: ${said}`).not.toBeNull()
  return account === undefined ? read! : { ...read!, account }
}

/** One sign-in stopped by its five-hour limit, back in two hours. */
const STOPPED = `claude is rate-limited (five_hour) — the turn may stall until it resets; resets ${iso(NOW + 2 * HOUR)}`
/** Another sign-in still answering, near its weekly limit, which resets in five days. */
const NEARLY = `claude is approaching its rate limit (seven_day); resets ${iso(NOW + 5 * DAY)}`

describe('one sign-in’s wall does not speak for another’s', () => {
  it('control: on one sign-in, the stopped wall speaks and the approach is subsumed', () => {
    const conditions = providerConditions(
      foldProviderLimits([wall(STOPPED, 'a'), wall(NEARLY, 'a')], [], NOW),
      NOW,
    )
    expect(conditions.map((one) => one.says)).toEqual([
      'Work on Claude has stopped. It comes back in 2 hours.',
    ])
  })

  it('on two sign-ins, "has stopped" comes back when the stopped one does', () => {
    const folded = foldProviderLimits([wall(STOPPED, 'a'), wall(NEARLY, 'b')], [], NOW)
    // The read keeps both: each sign-in's own wall is true.
    expect(folded.map((one) => [one.account, one.standing])).toEqual([
      ['a', 'stopped'],
      ['b', 'about-to-stop'],
    ])
    // What the band is handed when no usage reading has said which sign-in is in use: every one.
    const shown = limitsOfTheAccountInUse(
      { rows: folded, walk: 'every-provider-wall-recently-recorded', ledgers: 2, rowsUnread: 0 },
      {},
      NOW,
    )
    expect(shown.rows).toHaveLength(2)
    const stopped = providerConditions(shown.rows, NOW).find((one) => one.standing === 'stopped')
    expect(stopped?.resetsAt).toBe(NOW + 2 * HOUR)
    expect(stopped?.says).toBe('Work on Claude has stopped. It comes back in 2 hours.')
    // Its title carries the stopped sign-in's own line only.
    expect(stopped?.said).toEqual([STOPPED])
  })
})
