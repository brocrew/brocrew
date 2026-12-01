import { describe, expect, it } from 'vitest'
import type { RuntimeEvent } from '@brobot2/runtime'
import { BeingDoneTracker } from '../src/main/runtime/being-done'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'

/**
 * A compaction row ends the conversation's `compacting` pill: the compaction it showed is over. A
 * sub-agent's compaction is its own context, and the adapter never raises the conversation's pill
 * for it, so it must not end the pill the conversation is showing for its own compaction either.
 * Both folds read the same rule from the same events: the transcript, and `BeingDoneTracker`, which
 * feeds the rail and Team card. Pure folds over made-up events.
 */
const compacting: RuntimeEvent = { type: 'activity', phase: 'compacting' }
const helpersCompaction = {
  type: 'compaction',
  compactionId: 'cc_helper',
  parentToolCallId: 'toolu_task',
  source: 'compact_boundary',
} as RuntimeEvent
const ownCompaction: RuntimeEvent = {
  type: 'compaction',
  compactionId: 'cc_own',
  source: 'compact_boundary',
}

describe('a sub-agent’s compaction and the conversation’s compacting pill', () => {
  it('the transcript keeps the conversation’s pill', () => {
    const state = createTranscript()
    applyEvent(state, compacting)
    applyEvent(state, helpersCompaction)
    expect(state.activity).toEqual({ phase: 'compacting' })
  })

  it('the tracker keeps it too', () => {
    const tracker = new BeingDoneTracker(0)
    tracker.observe(compacting, 1)
    tracker.observe(helpersCompaction, 2)
    expect({ told: tracker.current.told, since: tracker.current.since }).toEqual({
      told: { said: 'an-activity', phase: 'compacting', detail: null },
      since: 1,
    })
  })

  it('control: the conversation’s own compaction ends the pill in both', () => {
    const state = createTranscript()
    applyEvent(state, compacting)
    applyEvent(state, ownCompaction)
    const tracker = new BeingDoneTracker(0)
    tracker.observe(compacting, 1)
    tracker.observe(ownCompaction, 2)
    expect({ renderer: state.activity, tracker: tracker.current.told }).toEqual({
      renderer: null,
      tracker: { said: 'nothing', because: 'no-activity-right-now' },
    })
  })
})
