import { describe, expect, it } from 'vitest'
import type { ScheduleLevel, ScheduleWakeResult } from '../src/shared/schedule-wake'
import {
  planScheduleAdmission,
  recordScheduleAdmission,
  type WakeAttemptState,
} from '../src/shared/schedule-wake-admission'

const now = Date.parse('2026-10-07T10:00:00Z')
const context = { zone: 'UTC', wakeLeadMs: 30_000 }
const unknown: ScheduleLevel = {
  jobs: [{ id: 'unknown', schedule: '0 11 * * *', recurring: false }],
  dropped: 0,
}
const future: ScheduleLevel = {
  jobs: [
    {
      id: 'future',
      schedule: '0 11 * * *',
      recurring: false,
      evidence: { originalNominalAt: now + 60 * 60_000 },
    },
  ],
  dropped: 0,
}
const nextRun = now + 58 * 60_000
/** A planner's answer as admission reads it: each job of the level due at `at`, unless timed. */
function wakeOf(
  level: ScheduleLevel,
  at: number,
  timed: Record<string, number>,
): ScheduleWakeResult {
  const plans = level.jobs.map((job) => ({
    job,
    result: { kind: 'unknown' as const, reason: 'no receipt', startAt: timed[job.id] ?? at },
  }))
  const starts = plans.map((plan) => plan.result.startAt)
  return {
    kept: level,
    missed: [],
    startAt: level.dropped > 0 ? at : starts.length === 0 ? null : Math.min(...starts),
    expectBy: null,
    plans,
  }
}
function admission(
  level: ScheduleLevel,
  state: WakeAttemptState = [],
  at = now,
  timing = context,
  timed: Record<string, number> = { future: nextRun },
) {
  const result = wakeOf(level, at, timed)
  return { result, plan: planScheduleAdmission(result, state, timing) }
}

describe('caller-owned reconciliation attempts', () => {
  it.each([
    ['a one-shot with no original occurrence', unknown],
    ['a job with no schedule or recurrence', { jobs: [{ id: 'missing' }], dropped: 0 }],
    [
      'an unsupported schedule',
      { jobs: [{ id: 'unsupported', recurring: false, schedule: '0 0 L * *' }], dropped: 0 },
    ],
    [
      'an impossible schedule',
      { jobs: [{ id: 'impossible', recurring: false, schedule: '0 0 31 2 *' }], dropped: 0 },
    ],
  ] as const)('permits one attempt for %s, unchanged across stop and re-arm', (_what, level) => {
    const first = admission(level)
    expect(first.plan.startAt).toBe(now)
    const attempted = recordScheduleAdmission(first.plan, now)
    for (const at of [now + 1, now + 60_000, now + 10 * 60_000]) {
      const rearmed = admission({ jobs: [...level.jobs], dropped: 0 }, attempted, at)
      expect(rearmed.plan.startAt).toBeNull()
    }
  })
  it('retains a shortfall while allowing one attempt per changed count', () => {
    const first = admission({ jobs: [], dropped: 2 })
    const attempted = recordScheduleAdmission(first.plan, now)
    const repeated = admission(first.result.kept, attempted, now + 60_000)
    expect(repeated.plan.startAt).toBeNull()
    expect(repeated.result.kept.dropped).toBe(2)
    const changed = admission({ jobs: [], dropped: 3 }, attempted, now + 60_000)
    expect(changed.plan.startAt).toBe(now + 60_000)
    expect(
      admission(changed.result.kept, recordScheduleAdmission(changed.plan, now + 60_000)).plan
        .startAt,
    ).toBeNull()
  })
  it('a material change permits a fresh attempt without reattempting unchanged records', () => {
    const level = { jobs: [{ id: 'a' }, { id: 'b' }], dropped: 0 }
    const first = admission(level)
    const attempted = recordScheduleAdmission(first.plan, now)
    const changed = admission(
      { ...level, jobs: [{ id: 'a', schedule: '0 12 * * *' }, { id: 'b' }] },
      attempted,
    )
    expect(changed.plan.startAt).toBe(now)
    expect(changed.plan.requests.map((request) => request.key)).toEqual([
      JSON.stringify(['job', 'a']),
    ])
    const retry = admission(
      changed.result.kept,
      recordScheduleAdmission(changed.plan, now),
      now + 1,
    )
    expect(retry.plan.startAt).toBeNull()
    expect(retry.result.kept.jobs).toHaveLength(2)
  })
  it('reordering or unrelated level changes do not reset a job attempt', () => {
    const level = { jobs: [{ id: 'a' }, { id: 'b' }], dropped: 0 }
    const first = admission(level)
    const attempted = recordScheduleAdmission(first.plan, now)
    const reordered = admission({ ...level, jobs: [...level.jobs].reverse() }, attempted, now + 1)
    expect(reordered.plan.startAt).toBeNull()
    const shortfall = admission({ ...level, dropped: 1 }, reordered.plan.state)
    expect(shortfall.plan.requests.map((request) => request.key)).toEqual(['shortfall'])
  })
  it('planning and blocked admission do not consume an attempt or mutate caller state', () => {
    const first = admission(unknown)
    const before = structuredClone(first.plan.state)
    expect(admission(unknown, first.plan.state, now + 1).plan.startAt).toBe(now + 1)
    expect(recordScheduleAdmission(first.plan, now - 1)).toEqual(first.plan.state)
    expect(recordScheduleAdmission(first.plan, NaN)).toEqual(first.plan.state)
    const accepted = recordScheduleAdmission(first.plan, now)
    expect(accepted[0]!.attempted).toBe(true)
    expect(first.plan.state).toEqual(before)
  })
  it('keeps the next established future wake after attempting an unknown record', () => {
    const level = { jobs: [...unknown.jobs, ...future.jobs], dropped: 0 }
    const first = admission(level)
    const attempted = recordScheduleAdmission(first.plan, now)
    expect(
      attempted.find((record) => record.key === JSON.stringify(['job', 'future']))?.attempted,
    ).toBe(false)
    const next = admission(first.result.kept, attempted, now + 1)
    expect(next.plan.startAt).toBe(nextRun)
  })
  it('does not repeat an already-due retained occurrence after a successful admission', () => {
    const level = {
      jobs: [
        {
          id: 'repeat',
          schedule: '0 * * * *',
          recurring: true,
          evidence: { createdAt: now - 2 * 60 * 60_000 },
        },
      ],
      dropped: 0,
    }
    const first = admission(level)
    expect(first.plan.startAt).toBe(now)
    expect(
      admission(first.result.kept, recordScheduleAdmission(first.plan, now), now + 60_000).plan
        .startAt,
    ).toBeNull()
  })
  it('clock passage across a one-shot cutoff cannot reset an admitted record', () => {
    const first = admission(future)
    const attempted = recordScheduleAdmission(first.plan, first.plan.startAt!)
    // Past the one-shot's cutoff the planner has no time for it and asks for a start at once.
    const rearmed = admission(future, attempted, now + 61 * 60_000, context, {})
    expect(rearmed.plan.startAt).toBeNull()
  })
  it('a zone or supplied lead change can permit one recalculated attempt', () => {
    const first = admission(unknown)
    const attempted = recordScheduleAdmission(first.plan, now)
    for (const timing of [
      { ...context, zone: 'America/New_York' },
      { ...context, wakeLeadMs: 60_000 },
    ]) {
      const changed = admission(unknown, attempted, now, timing)
      expect(changed.plan.startAt).toBe(now)
      expect(
        admission(unknown, recordScheduleAdmission(changed.plan, now), now + 1, timing).plan
          .startAt,
      ).toBeNull()
    }
  })
  it('authoritative removal then a new record does not inherit an old attempt', () => {
    const first = admission(unknown)
    const attempted = recordScheduleAdmission(first.plan, now)
    const removed = admission({ jobs: [], dropped: 0 }, attempted)
    expect(removed.plan.state).toEqual([])
    expect(admission(unknown, removed.plan.state).plan.startAt).toBe(now)
  })
  it('a start not yet admitted retains its attempt until the host actually admits it', () => {
    const first = admission(unknown)
    const rechecked = admission(first.result.kept, first.plan.state, now + 1)
    expect(rechecked.plan.startAt).toBe(now + 1)
    const accepted = recordScheduleAdmission(rechecked.plan, now + 1)
    expect(admission(first.result.kept, accepted, now + 2).plan.startAt).toBeNull()
  })
  it('a missed-job notice is started for once per revision, and once more when it changes', () => {
    const notice = (revision: string): ScheduleWakeResult => ({
      ...wakeOf({ jobs: [], dropped: 0 }, now, {}),
      noticeRequests: [{ id: 'gone', revision, startAt: now }],
    })
    const first = planScheduleAdmission(notice('1'), [], context)
    expect(first.startAt).toBe(now)
    const told = recordScheduleAdmission(first, now)
    expect(planScheduleAdmission(notice('1'), told, context).startAt).toBeNull()
    expect(planScheduleAdmission(notice('2'), told, context).startAt).toBe(now)
  })
})
