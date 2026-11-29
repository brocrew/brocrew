import { describe, expect, it } from 'vitest'
import { planScheduleAdmission } from '../src/shared/schedule-wake-admission'
import {
  recordScheduleObservation,
  validateScheduleObservation,
} from '../src/shared/schedule-receipts'
import {
  base,
  cause,
  context,
  created,
  deletePair,
  durable,
  jobTarget,
  nominal,
  pair,
  plan,
  record,
  scope,
} from './helpers/schedule-receipts-fixture'

/**
 * Confirmed cancellation projection (spec16/A16). Split from `schedule-receipts-clean-room.test.ts`
 * with every test name unchanged.
 */

describe('confirmed cancellation projection (spec16/A16)', () => {
  it.each([false, true])(
    'removes a confirmed target and updates count during an open turn (recurring=%s)',
    (recurring) => {
      let ledger = created([
        ...pair('target', { recurring }),
        ...pair('other', { schedule: '3 11 * * *' }),
      ])
      ledger = durable(
        record(ledger, { ...base('open-turn'), kind: 'lifecycle', phase: 'started' }),
      )
      const before = plan(ledger)
      const unaffected = before.wake.plans.find((row) => row.job.id === 'other')!.result
      expect(before.currentListing.count).toBe(2)
      const receipts = deletePair({ kind: 'cancel', target: jobTarget(ledger) })
      ledger = durable(record(ledger, ...receipts))
      const after = plan(ledger)
      expect(after.currentListing).toMatchObject({
        revision: ledger.revision,
        publishable: true,
        count: 1,
      })
      expect(after.currentListing.jobs.map((row) => row.job.id)).toEqual(['other'])
      expect(after.wake.plans[0]!.result).toEqual(unaffected)
      expect(
        after.states.find((state) => state.generation.jobId === 'target')!.generation.cancellation,
      ).toBe('confirmed')
      expect(after.states.find((state) => state.generation.jobId === 'target')!.dueConfirmed).toBe(
        false,
      )
      expect(after.notices).toEqual([])
      expect(
        ledger.observations.some(
          (row) => row.kind === 'listing' || (row.kind === 'lifecycle' && row.phase === 'stopped'),
        ),
      ).toBe(false)
    },
  )
  it('keeps a pending delete visible, then publishes an empty listing on confirmed last-job deletion', () => {
    let ledger = created()
    const [call, result] = deletePair({ kind: 'cancel', target: jobTarget(ledger) })
    const originalRevision = plan(ledger).wake.kept.jobs[0]!.evidence!.receiptRevision
    ledger = durable(record(ledger, call))
    const pending = plan(ledger)
    expect(pending.currentListing.count).toBe(1)
    expect(pending.currentListing.jobs[0]).toMatchObject({
      cancellation: 'unconfirmed',
      cancellationLabel: 'cancellation not confirmed',
    })
    expect(pending.wake.kept.jobs[0]!.evidence!.receiptRevision).toBe(originalRevision)
    const unsaved = record(ledger, result)
    expect(plan(unsaved).currentListing.publishable).toBe(false)
    ledger = durable(unsaved)
    expect(plan(ledger).currentListing).toMatchObject({ count: 0, jobs: [], publishable: true })
    expect(plan(ledger).wake.startAt).toBeNull()
  })
  it.each(['failed', 'interrupted', 'cancelled', 'unknown'] as const)(
    'keeps an %s cancellation listed without false firing or notices',
    (outcome) => {
      let ledger = created()
      const [call, result] = deletePair({ kind: 'cancel', target: jobTarget(ledger) })
      result.outcome = outcome
      ledger = durable(record(ledger, call, result))
      const view = plan(ledger)
      expect(view.currentListing.count).toBe(1)
      expect(view.currentListing.jobs[0]!.cancellationLabel).toBe(
        outcome === 'failed' ? 'cancellation failed' : 'cancellation not confirmed',
      )
      expect(view.states[0]!.dueConfirmed).toBe(false)
      expect(view.notices).toEqual([])
    },
  )
  it('does not confirm unmatched, mismatched, unsupported or amended-to-another-target results', () => {
    const ledger = created([...pair('first'), ...pair('second')])
    const [call, result] = deletePair({ kind: 'cancel', target: jobTarget(ledger) })
    expect(plan(durable(record(ledger, result))).currentListing.count).toBe(2)
    expect(
      plan(durable(record(ledger, call, { ...result, toolUseId: 'unmatched' }))).currentListing
        .count,
    ).toBe(2)
    const pending = durable(record(ledger, call))
    const invalid = recordScheduleObservation(pending, { ...result, jobId: ['first', 'second'] })
    expect(invalid.accepted).toBe(false)
    expect(plan(invalid.ledger).currentListing.jobs[0]!.cancellationLabel).toBe(
      'cancellation not confirmed',
    )
    expect(
      plan(durable(record(ledger, call, { ...result, jobId: 'other-identity' }))).currentListing
        .count,
    ).toBe(2)
    const amended = durable(
      record(ledger, call, {
        ...result,
        executedInput: { kind: 'cancel', target: jobTarget(ledger, 1) },
      }),
    )
    expect(plan(amended).currentListing.jobs.map((row) => row.job.id)).toEqual(['first'])
    expect(plan(amended).currentListing.jobs[0]!.cancellationLabel).toBeNull()
  })
  it('scopes cancellation to the conversation/lineage/generation despite identical prompts and reused IDs', () => {
    const otherScope = {
      ...scope,
      conversationId: 'another-conversation',
      providerId: 'another-provider',
    }
    let ledger = created([...pair('shared-id'), ...pair('shared-id', { scope: otherScope })])
    const target = jobTarget(ledger)
    const receipts = deletePair({ kind: 'cancel', target })
    ledger = durable(record(ledger, ...receipts))
    expect(plan(ledger).currentListing.count).toBe(0)
    expect(plan(ledger, {}, otherScope).currentListing.count).toBe(1)
    ledger = created([...ledger.observations, ...pair('shared-id')])
    ledger = durable(record(ledger, ...receipts))
    expect(plan(ledger).currentListing.count).toBe(1)
    expect(plan(ledger).currentListing.jobs[0]!.job.evidence!.generation).not.toBe(
      target.generation,
    )
  })
  it('replays idempotently and a stale positive list cannot resurrect the cancelled generation', () => {
    let ledger = created()
    const receipts = deletePair({ kind: 'cancel', target: jobTarget(ledger) })
    ledger = durable(record(ledger, ...receipts))
    expect(record(ledger, ...receipts)).toBe(ledger)
    ledger = durable(
      record(ledger, {
        ...base('stale-positive'),
        kind: 'listing',
        complete: true,
        dropped: 0,
        reference: 'fictional-stale-list',
        jobs: [{ jobId: 'job', schedule: '0 11 * * *', recurring: false }],
      }),
    )
    expect(plan(ledger).currentListing.count).toBe(0)
    expect(plan(ledger).notices).toEqual([])
    expect(plan(ledger).wake.startAt).toBeNull()
  })
  it('fresh queued admission excludes the cancelled job and preserves unrelated requests and actual-fire history', () => {
    let ledger = created([...pair('queued'), ...pair('unrelated', { schedule: '3 11 * * *' })])
    const queued = planScheduleAdmission(plan(ledger).wake, [], context)
    ledger = durable(record(ledger, ...deletePair({ kind: 'cancel', target: jobTarget(ledger) })))
    const fresh = planScheduleAdmission(plan(ledger).wake, queued.state, context)
    expect(fresh.requests).toHaveLength(1)
    expect(fresh.requests[0]!.key).toContain('unrelated')
    const target = jobTarget(ledger, 1)
    ledger = durable(
      record(ledger, {
        ...base('already-executing', nominal),
        kind: 'fire',
        target,
        proof: cause,
        turnRef: 'fictional-active-turn',
      }),
    )
    ledger = durable(record(ledger, ...deletePair({ kind: 'cancel', target })))
    const active = plan(ledger, { now: nominal })
    expect(active.currentListing.count).toBe(0)
    expect(active.states.find((row) => row.generation.jobId === 'unrelated')).toMatchObject({
      actualFireAt: nominal,
      dueConfirmed: true,
    })
    expect(planScheduleAdmission(active.wake, fresh.state, context).startAt).toBeNull()
  })
  it('partial confirmations remove only individually acknowledged targets and aggregate later acknowledgments', () => {
    const ledger = created([...pair('a'), ...pair('b')])
    const requested = [jobTarget(ledger), jobTarget(ledger, 1)]
    const [call, result] = deletePair({ kind: 'cancel', targets: requested })
    expect(plan(durable(record(ledger, call, result))).currentListing.count).toBe(2)
    result.confirmedTargets = [requested[0]!]
    const partial = durable(record(ledger, call, result))
    expect(plan(partial).currentListing.jobs.map((row) => row.job.id)).toEqual(['b'])
    expect(plan(partial).currentListing.jobs[0]!.cancellationLabel).toBe(
      'cancellation not confirmed',
    )
    const later = {
      ...result,
      ...base('later-individual-confirmation'),
      confirmedTargets: [requested[1]!],
    }
    expect(plan(durable(record(partial, later))).currentListing.count).toBe(0)
    expect(
      validateScheduleObservation({
        ...result,
        confirmedTargets: [{ jobId: 'other', generation: 'not-requested' }],
      }).kind,
    ).toBe('invalid')
  })
})
