import { describe, expect, it } from 'vitest'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { AN_ANSWER_HELD_THEN_LOST } from '../src/shared/human-answer-contracts'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'

/**
 * The record the next launch writes into a sender's ledger when an answer or a message it held for
 * a busy conversation was dropped by a crash: the sender's transcript shows exactly one warning that
 * says so, with no ids in it, and nothing else.
 */
const shownFor = (event: Record<string, unknown>) => {
  const state = createTranscript()
  applyEvent(state, event as unknown as TranscriptEvent)
  return state.items.map((item) =>
    item.kind === 'notice' ? { kind: item.kind, level: item.level, text: item.text } : item,
  )
}

const lost = (about: Record<string, string>) => ({
  type: 'reply_undelivered',
  ...about,
  parent: 'sess_ada',
  because: AN_ANSWER_HELD_THEN_LOST,
})

describe('an answer or a message the app held and then lost', () => {
  it('an answer to a question shows one warning in the sender’s transcript', () => {
    expect(shownFor(lost({ question: 'req_schema' }))).toEqual([
      { kind: 'notice', level: 'warn', text: 'the answer did not reach its recipient' },
    ])
  })

  it('a message shows one warning in the sender’s transcript', () => {
    expect(shownFor(lost({ message: 'msg_note' }))).toEqual([
      { kind: 'notice', level: 'warn', text: 'the message did not reach its recipient' },
    ])
  })

  it('a row naming nothing it carried shows nothing, as before', () => {
    expect(shownFor(lost({}))).toEqual([])
  })
})
