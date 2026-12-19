import type { TranscriptEvent } from '../src/shared/conversation-events'
import { wakeWorkLedger } from './helpers/wake-work-fixture'
import { describe, expect, it } from 'vitest'

/**
 * # 🔴 F080 review (484) — a stop's asker belongs to the wake it cut, in a ledger written before F080
 *
 * A wake recorded before F080 has no `turn` row: it is `status: working`, then `idle`, and the fold
 * ends it on that `idle` (D-013). The F080 review found a person's stop of one such wake carried over
 * and named that person on the NEXT wake, which ended by itself — and fixed it in both arms: the
 * `startedBy` row's (pinned in `a-stop-cuts-the-drive…` §2) and this older one's, which nothing
 * pinned.
 *
 * ⚑ Each case has its control one fact over: the same two wakes in a ledger written since F080.
 */

// ⚑ **F097 · the giver's note opens the turn**: one a person's own words opened would leave the work
// waiting on them at its end, and these drives are about who STOPPED them, not about who wrote.
const { assigned, aTurnOpens, theTask } = wakeWorkLedger()

const working: TranscriptEvent = { type: 'status', state: 'working' }
const idle: TranscriptEvent = { type: 'status', state: 'idle' }
const turnEnds: TranscriptEvent = { type: 'turn', state: 'completed' }
const aPersonStops: TranscriptEvent = { type: 'work_interrupted', by: 'a-person' }

const theBriefsTurn: TranscriptEvent[] = [assigned, aTurnOpens, working, turnEnds, idle]

describe('484 · a stop names the wake it cut, and never the next — in a ledger written before F080', () => {
  it('🔴 a person stops a wake with no turn row; the next such wake ends by itself and names nobody', () => {
    // ⚑ The wake as a ledger before F080 holds it: `working`, the ask, then `idle` — no `turn`.
    const stopped = [...theBriefsTurn, working, aPersonStops, idle]
    const first = theTask(stopped)
    // ⚑ The premise: the stop is the person's, on the wake it cut.
    expect(first).toMatchObject({ state: 'stalled', stalledBy: { by: 'a-person' } })

    const next = theTask([...stopped, working, idle])
    expect(next.state).toBe('stalled')
    expect(next.stalledBecause).toBe('turn_ended')
    expect(next.stalledBy, 'the person’s stop was carried onto a wake it never cut').toBeNull()
    expect(next.stalledAt ?? 0).toBeGreaterThan(first.stalledAt ?? Number.POSITIVE_INFINITY)
  })

  it('⚑ the control — the same two wakes written since F080, each on its own `turn` row', () => {
    const aWake = (end: TranscriptEvent): TranscriptEvent[] => [
      { type: 'provider_turn' },
      working,
      ...(end.type === 'work_interrupted' ? [end] : []),
      {
        type: 'turn',
        state: end.type === 'work_interrupted' ? 'interrupted' : 'completed',
        ...(end.type === 'work_interrupted' ? { wordOf: 'this-app' as const } : {}),
        startedBy: 'the-provider',
      },
      idle,
    ]
    const stopped = [...theBriefsTurn, ...aWake(aPersonStops)]
    expect(theTask(stopped)).toMatchObject({
      stalledBecause: 'turn_interrupted',
      stalledBy: { by: 'a-person' },
    })
    const next = theTask([...stopped, ...aWake(turnEnds)])
    expect(next).toMatchObject({ stalledBecause: 'turn_ended', stalledBy: null })
  })
})
