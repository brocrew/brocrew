import { describe, expect, it } from 'vitest'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import { visibleItems } from '../src/renderer/src/lib/transcript-mode'
import { fromOutside, inACard } from '../src/renderer/src/lib/from-outside'

const turn = {
  type: 'turn_summary',
  status: 'completed',
  detail: 'Checked the fictional change',
  needsAction: 'Review the fictional change',
} satisfies TranscriptEvent
const command = {
  type: 'command_summary',
  description: 'Checking the fictional change',
} satisfies TranscriptEvent

describe('common summary transcript facts', () => {
  it('folds each supplied summary once in event order, with ledger time and ordinal', () => {
    const state = createTranscript()
    applyEvent(state, command, 100, 1)
    applyEvent(state, turn, 200, 2)
    expect(state.items).toEqual([
      expect.objectContaining({
        kind: 'commandSummary',
        description: 'Checking the fictional change',
        at: 100,
        ordinal: 1,
      }),
      expect.objectContaining({
        kind: 'turnSummary',
        status: 'completed',
        detail: 'Checked the fictional change',
        needsAction: 'Review the fictional change',
        at: 200,
        ordinal: 2,
      }),
    ])
    expect(visibleItems(state.items)).toEqual(state.items)
    expect(visibleItems(state.items, true)).toEqual(state.items)
    for (const item of state.items) {
      expect(fromOutside(item)).toBeNull()
      expect(inACard(item)).toBe(false)
    }
  })
})
