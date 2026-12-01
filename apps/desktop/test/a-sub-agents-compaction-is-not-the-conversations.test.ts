import { describe, expect, it } from 'vitest'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import { compactions } from '../src/renderer/src/lib/context-meter'

/**
 * A sub-agent compacts its own context, not the conversation's. The conversation's transcript draws
 * a compaction row as the line above which the agent no longer remembers, fades everything above
 * it, and counts it in the history. A sub-agent's compaction must not do any of that to the
 * conversation that dispatched it. Pure fold over made-up events.
 */
describe('a sub-agent’s compaction is not the conversation’s', () => {
  it('draws no compaction row in the conversation, so nothing above it is faded or counted', () => {
    const state = createTranscript()
    applyEvent(state, { type: 'user_turn', text: 'split the work' })
    applyEvent(state, { type: 'assistant_message', text: 'Dispatching a helper.' })
    applyEvent(state, {
      type: 'compaction',
      parentToolCallId: 'toolu_task',
      before: 90_000,
      after: 10_000,
      trigger: 'auto',
      source: 'compact_boundary',
    })
    expect({
      rows: state.items.filter((item) => item.kind === 'compaction').length,
      counted: compactions(state).length,
    }).toEqual({ rows: 0, counted: 0 })
  })

  it('control: the conversation’s own compaction is drawn and counted once', () => {
    const state = createTranscript()
    applyEvent(state, { type: 'user_turn', text: 'split the work' })
    applyEvent(state, {
      type: 'compaction',
      before: 90_000,
      after: 10_000,
      trigger: 'auto',
      source: 'compact_boundary',
    })
    expect({
      rows: state.items.filter((item) => item.kind === 'compaction').length,
      counted: compactions(state).length,
    }).toEqual({ rows: 1, counted: 1 })
  })
})
