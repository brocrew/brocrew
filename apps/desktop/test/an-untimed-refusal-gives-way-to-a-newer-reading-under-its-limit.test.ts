import { describe, expect, it } from 'vitest'
import {
  limitsOfTheAccountInUse,
  type ReadingInUse,
} from '../src/main/usage-readings/limits-in-use'
import { readProviderLimit, type ProviderLimitSeen } from '../src/shared/provider-limit'

/**
 * A refusal that named no reset stood until a later success or a month. The provider's own figures
 * now say, newer than the refusal, that the account is under its limit: it no longer stands.
 */
const NOW = Date.UTC(2026, 11, 10, 23, 0)
const RECORDED = NOW - 2 * 86_400_000

function refusal(said: string): ProviderLimitSeen {
  const wall = readProviderLimit(said, RECORDED)
  if (wall === null) throw new Error('fictional limit not recognized')
  return wall
}
const walk = (...rows: ProviderLimitSeen[]) => ({
  walk: 'every-provider-wall-recently-recorded' as const,
  rows,
  ledgers: 1,
  rowsUnread: 0,
})
const reading = (over: Partial<ReadingInUse>): ReadingInUse => ({
  window: 'seven_day',
  usedPercent: 12,
  resetsAt: NOW + 86_400_000,
  at: NOW - 60_000,
  ...over,
})
const standing = (rows: ProviderLimitSeen[], readings: ReadingInUse[]) =>
  limitsOfTheAccountInUse(walk(...rows), { claude: readings }, NOW).rows.map((row) => row.standing)

describe('an untimed refusal and a newer reading', () => {
  const untimed = () => refusal('claude is rate-limited (seven_day)')

  it('gives way when a newer counted reading is well under its limit', () => {
    expect(standing([untimed()], [reading({})])).toEqual([])
  })

  it('stands when the reading is older than the refusal', () => {
    expect(standing([untimed()], [reading({ at: RECORDED - 1 })])).toEqual(['stopped'])
  })

  it('stands when a newer reading is near its limit, or names no figure', () => {
    expect(standing([untimed()], [reading({ usedPercent: 91 })])).toEqual(['stopped'])
    expect(standing([untimed()], [reading({ usedPercent: 100 })])).toEqual(['stopped'])
    expect(standing([untimed()], [reading({ usedPercent: null })])).toEqual(['stopped'])
    expect(
      standing([untimed()], [reading({}), reading({ window: 'five_hour', usedPercent: 100 })]),
    ).toEqual(['stopped'])
  })

  it('stands when there is no reading, and keeps a refusal that names its own reset', () => {
    expect(standing([untimed()], [])).toEqual(['stopped'])
    const timed = refusal(
      `claude is rate-limited (seven_day); resets ${new Date(NOW + 86_400_000).toISOString()}`,
    )
    expect(standing([timed], [reading({})])).toEqual(['stopped'])
  })
})
