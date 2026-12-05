import { describe, expect, it } from 'vitest'
import { limitsForDisplay } from '../src/main/usage-readings/limit-meaning'
import {
  limitIdentity,
  limitsOfTheAccountInUse,
  type ReadingInUse,
} from '../src/main/usage-readings/limits-in-use'
import { providerStopNotice } from '../src/renderer/src/lib/live-signal'
import { atItsLimitSays, bandSays, usageSays } from '../src/renderer/src/lib/usage-limit'
import {
  foldProviderLimits,
  providerConditions,
  readProviderLimit,
  type ProviderLimitSeen,
} from '../src/shared/provider-limit'
import { holdTheCatalogue } from './lib/answered-catalogue'

/**
 * Two of a person's agents can run on two sign-ins of one provider, and the limits read keeps each
 * sign-in's walls apart. The band's sentence about that provider must not say work has stopped and
 * name, as when it comes back, the reset of a sign-in that has not stopped; and while another
 * sign-in still works, the band says the stop is on one sign-in. The Providers card keeps its words.
 */

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0)
const HOUR = 3_600_000
const DAY = 24 * HOUR
const iso = (at: number): string => new Date(at).toISOString()
const A = limitIdentity('claude', 'account', 'a')
const B = limitIdentity('claude', 'account', 'b')
const C = limitIdentity('claude', 'account', 'c')

function wall(said: string, account?: string): ProviderLimitSeen {
  const read = readProviderLimit(said, NOW - HOUR)
  expect(read, `not recognised as a wall: ${said}`).not.toBeNull()
  return account === undefined ? read! : { ...read!, account }
}

/** A sign-in stopped by its five-hour limit, back in two hours. */
const STOPPED = `claude is rate-limited (five_hour) — the turn may stall until it resets; resets ${iso(NOW + 2 * HOUR)}`
/** A sign-in stopped by its weekly limit, back in five days. */
const STOPPED_WEEK = `claude is rate-limited (seven_day) — the turn may stall until it resets; resets ${iso(NOW + 5 * DAY)}`
/** A sign-in still answering, near its weekly limit, which resets in five days. */
const NEARLY = `claude is approaching its rate limit (seven_day); resets ${iso(NOW + 5 * DAY)}`

const ON_ONE = 'Work on Claude has stopped on one sign-in. It comes back in 2 hours.'

/** Claude's one condition as the read hands it over, and the words each surface draws from it. */
function surfaces(walls: readonly ProviderLimitSeen[], usage: readonly ReadingInUse[] = []) {
  const shown = limitsOfTheAccountInUse(
    {
      rows: foldProviderLimits(walls, [], NOW),
      walk: 'every-provider-wall-recently-recorded',
      ledgers: 2,
      rowsUnread: 0,
    },
    { claude: usage },
    NOW,
  )
  const words = (rows: readonly ProviderLimitSeen[]) => {
    const conditions = providerConditions(rows, NOW)
    expect(conditions).toHaveLength(1)
    const condition = conditions[0]!
    return {
      condition,
      chip: bandSays(condition, NOW),
      rail: providerStopNotice({ walls: conditions, unread: false })?.title ?? '',
      card: usageSays(condition, NOW),
      cardHead: atItsLimitSays(condition, NOW),
    }
  }
  // With each limit's meaning, as the host hands it; and without, as an old reply does.
  return { ...words(limitsForDisplay(shown).rows), raw: words(shown.rows) }
}

/** Nothing on any surface speaks of sign-ins. */
function toldAsBefore(told: ReturnType<typeof surfaces>): void {
  for (const one of [told, told.raw]) {
    expect(one.condition.saysOnOneSignIn).toBeUndefined()
    expect([one.chip, one.rail, one.card, one.cardHead].join(' ')).not.toContain('sign-in')
  }
}

holdTheCatalogue()

describe('one sign-in’s wall does not speak for another’s', () => {
  it('on one sign-in, the stopped wall speaks alone and says nothing of sign-ins', () => {
    const told = surfaces([wall(STOPPED, A), wall(NEARLY, A)])
    expect(told.condition.says).toBe('Work on Claude has stopped. It comes back in 2 hours.')
    toldAsBefore(told)
  })

  it('on two sign-ins with one stopped, the band says it comes back when that one does, on one sign-in', () => {
    expect(
      foldProviderLimits([wall(STOPPED, A), wall(NEARLY, B)], [], NOW).map((one) => [
        one.account,
        one.standing,
      ]),
    ).toEqual([
      [A, 'stopped'],
      [B, 'about-to-stop'],
    ])
    const told = surfaces([wall(STOPPED, A), wall(NEARLY, B)])
    expect(told.condition.standing).toBe('stopped')
    expect(told.condition.resetsAt).toBe(NOW + 2 * HOUR)
    // Its title carries the stopped sign-in's own line only.
    expect(told.condition.said).toEqual([STOPPED])
    expect(told.chip).toBe('Claude has reached its 5-hour limit on one sign-in; it resets in 2 h.')
    expect(told.rail).toContain(ON_ONE)
    expect(told.raw.chip).toBe(ON_ONE)
    expect(told.raw.rail).toContain(ON_ONE)
    // The Providers card keeps its own words, with the stopped sign-in's reset.
    expect(told.card).toBe('Claude has reached its 5-hour limit; it resets in 2 h.')
    expect(told.raw.card).toBe('Work on Claude has stopped. It comes back in 2 hours.')
    expect(told.raw.cardHead).toBe('Work on Claude has stopped. It comes back in 2 hours.')
    expect(told.cardHead).not.toContain('sign-in')
  })

  it('when one sign-in stopped on two limits and another works, the band says one sign-in', () => {
    const told = surfaces([wall(STOPPED, A), wall(STOPPED_WEEK, A), wall(NEARLY, B)])
    expect(told.condition.saysOnOneSignIn).toBe(
      'Work on Claude has stopped on one sign-in. It comes back in 5 days.',
    )
    expect(told.chip).toContain('limits on one sign-in;')
  })

  it('on two sign-ins that both stopped, it is told as before', () => {
    const told = surfaces([wall(STOPPED, A), wall(STOPPED_WEEK, B)])
    expect(told.condition.says).toBe('Work on Claude has stopped. It comes back in 5 days.')
    toldAsBefore(told)
  })

  it('on two stopped sign-ins beside a third that works, it does not say one sign-in', () => {
    toldAsBefore(surfaces([wall(STOPPED, A), wall(STOPPED_WEEK, B), wall(NEARLY, C)]))
  })

  it('when a reading names the sign-in in use, only its wall is told, as before', () => {
    const inUse: ReadingInUse = {
      window: 'five_hour',
      usedPercent: 100,
      resetsAt: NOW + 2 * HOUR,
      at: NOW - HOUR / 2,
      account: 'a',
    }
    const told = surfaces([wall(STOPPED, A), wall(NEARLY, B)], [inUse])
    expect(told.condition.says).toBe('Work on Claude has stopped. It comes back in 2 hours.')
    toldAsBefore(told)
  })

  it('a record that names no sign-in is not counted as another sign-in', () => {
    toldAsBefore(surfaces([wall(STOPPED, A), wall(NEARLY)]))
  })

  it('a stopped record that names no sign-in may be another, so it does not say one sign-in', () => {
    toldAsBefore(surfaces([wall(STOPPED, A), wall(STOPPED_WEEK), wall(NEARLY, B)]))
  })
})
