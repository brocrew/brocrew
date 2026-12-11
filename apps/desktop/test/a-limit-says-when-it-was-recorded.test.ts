import { describe, expect, it } from 'vitest'
import type { LimitsDisplayReading } from '../src/shared/limits-display'
import { fullTime } from '../src/renderer/src/lib/clock'
import { providerStopNotice } from '../src/renderer/src/lib/live-signal'
import { providerLimitsView } from '../src/renderer/src/lib/persons-queue'
import { readProviderLimit } from '../src/shared/provider-limit'

/**
 * A refusal is dated by when this app recorded it. Dating it by when the app looked made a days-old
 * refusal read "as of now", and the date moved at every look.
 */
const RECORDED = Date.UTC(2026, 11, 8, 9, 30)
const LOOKED = Date.UTC(2026, 11, 10, 23, 44)

function reading(): LimitsDisplayReading {
  const wall = readProviderLimit('claude is rate-limited (seven_day)', RECORDED)
  if (wall === null) throw new Error('fictional limit not recognized')
  return {
    operation: 1,
    databaseEpoch: 1,
    signInEpoch: 1,
    pinStartedAt: LOOKED,
    pinFinishedAt: LOOKED + 1,
    evaluatedAt: LOOKED,
    usageAt: LOOKED,
    finishedAt: LOOKED + 2,
    walked: {
      walk: 'every-provider-wall-recently-recorded',
      rows: [wall],
      ledgers: 1,
      rowsUnread: 0,
    },
  }
}

describe('a limit says when it was recorded', () => {
  it('names the instant the refusal was recorded on the rail, not the look', () => {
    const view = providerLimitsView(null, true, LOOKED, { status: 'ready', reading: reading() })
    const notice = providerStopNotice(view)
    expect(notice?.text).toContain(fullTime(RECORDED))
    expect(notice?.text).not.toContain(fullTime(LOOKED))
  })

  it('carries that instant on the condition the Providers card draws', () => {
    const view = providerLimitsView(null, true, LOOKED, { status: 'ready', reading: reading() })
    expect(view?.walls[0]?.recordedAt).toBe(RECORDED)
  })
})
