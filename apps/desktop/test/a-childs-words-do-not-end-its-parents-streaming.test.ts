import { describe, expect, it } from 'vitest'
import type { RuntimeEvent } from '@brobot2/runtime'
import { BeingDoneTracker } from '../src/main/runtime/being-done'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'

/**
 * `BeingDoneTracker` says it reads the transcript fold's rules from the same events. A sub-agent's
 * message is its card's: the conversation's own streamed answer is still being written. The
 * transcript fold leaves the conversation's streaming alone for it. The tracker, which feeds the
 * rail and Team card, must say the same. Pure folds over made-up events.
 */
const delta: RuntimeEvent = { type: 'assistant_delta', text: 'I am writing the summary ' }
const childSpeaks: RuntimeEvent = {
  type: 'assistant_message',
  text: 'The helper found three files.',
  parentToolCallId: 'toolu_task',
} as RuntimeEvent

describe('a sub-agent’s message and its parent’s streaming', () => {
  it('the transcript fold keeps the parent streaming (the rule to match)', () => {
    const state = createTranscript()
    applyEvent(state, delta)
    applyEvent(state, childSpeaks)
    expect(state.streamingId).not.toBeNull()
  })

  it('the tracker keeps the parent streaming too', () => {
    const tracker = new BeingDoneTracker(0)
    tracker.observe(delta, 1)
    expect(tracker.current.streaming).toBe(true)
    tracker.observe(childSpeaks, 2)
    expect({ streaming: tracker.current.streaming, since: tracker.current.since }).toEqual({
      streaming: true,
      since: 1,
    })
  })

  it('control: the parent’s own message ends its streaming in both', () => {
    const own: RuntimeEvent = { type: 'assistant_message', text: 'I am writing the summary done.' }
    const state = createTranscript()
    applyEvent(state, delta)
    applyEvent(state, own)
    const tracker = new BeingDoneTracker(0)
    tracker.observe(delta, 1)
    tracker.observe(own, 2)
    expect({ renderer: state.streamingId, tracker: tracker.current.streaming }).toEqual({
      renderer: null,
      tracker: false,
    })
  })
})
