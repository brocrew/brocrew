import { describe, expect, it } from 'vitest'
import type { PersistedEventInfo, TranscriptEvent } from '../src/shared/conversation-events'
import { derivePieces } from '../src/shared/tasks'

/**
 * Every failed turn's error reaches the piece it was for. A give to an idle conversation writes its
 * brief's turn before the piece (`user_turn`, then `work_given`); a give held behind a turn writes
 * them the other way round. Either way, the turn that fails names its piece, and that piece keeps
 * the provider's words.
 */

const giver = 'sess_giver'
const given = (piece: string, label: string): TranscriptEvent => ({
  type: 'work_given',
  piece,
  label,
  parent: 'work_root',
  givenBy: giver,
  title: 'Draft notes',
  brief: 'Draft notes.',
})
const briefOf = (piece: string, label: string): TranscriptEvent => ({
  type: 'user_turn',
  text: 'Draft notes.',
  attribution: 'app_authored',
  relayedFrom: giver,
  piece,
  label,
})
const working: TranscriptEvent = { type: 'status', state: 'working' }
const idle: TranscriptEvent = { type: 'status', state: 'idle' }
const failed = (message: string): TranscriptEvent => ({
  type: 'turn',
  state: 'failed',
  providerFailure: { message },
})

const fold = (events: TranscriptEvent[]) =>
  derivePieces(
    'sess_holder',
    events.map((event, ordinal): PersistedEventInfo => ({ ordinal, at: 1_000 + ordinal, event })),
  )

const theFirstFails = [given('work_1', 'W3.1'), briefOf('work_1', 'W3.1'), working]
const firstError = failed('This model is unavailable. Attempt 1.')
const secondError = failed('This model is unavailable. Attempt 2.')

describe('a failed turn tells the piece it was for', () => {
  it('a second give to an idle conversation: its brief comes before its piece', () => {
    const [first, second] = fold([
      ...theFirstFails,
      firstError,
      idle,
      briefOf('work_2', 'W3.2'),
      given('work_2', 'W3.2'),
      working,
      secondError,
      idle,
    ])
    expect(first?.providerTurnFailure?.message).toBe('This model is unavailable. Attempt 1.')
    expect(second).toMatchObject({ state: 'stalled', stalledBecause: 'turn_ended' })
    expect(second?.providerTurnFailure?.message).toBe('This model is unavailable. Attempt 2.')
  })

  it('a second give held behind a turn: its piece comes before its brief', () => {
    const [first, second] = fold([
      ...theFirstFails,
      firstError,
      idle,
      given('work_2', 'W3.2'),
      briefOf('work_2', 'W3.2'),
      working,
      secondError,
      idle,
    ])
    expect(first?.providerTurnFailure?.message).toBe('This model is unavailable. Attempt 1.')
    expect(second?.providerTurnFailure?.message).toBe('This model is unavailable. Attempt 2.')
  })
})
