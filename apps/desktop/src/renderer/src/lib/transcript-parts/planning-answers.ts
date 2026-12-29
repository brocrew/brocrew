import type { TranscriptEvent } from '../../../../shared/conversation-events'
import type { TranscriptState } from '../transcript-state-contracts'

/**
 * Follows what planning has brought since it was last turned on: a finished plan, where the provider
 * records one, and a finished answer. A turn that ends on a question, is stopped or fails is no
 * answer, and neither is the end of a turn that began before planning.
 */
export function followPlanning(
  state: TranscriptState,
  event: TranscriptEvent,
  ordinal: number | undefined,
): void {
  // From its first event on, everything a conversation has brought is in what is read.
  if (ordinal === 0) nothingYet(state)
  switch (event.type) {
    case 'user_command':
      if (event.command === 'entered_plan_mode') nothingYet(state)
      return
    case 'plan_update':
      if (event.body) state.planCame = true
      return
    case 'user_turn':
    case 'provider_turn':
      state.answering = 'open'
      return
    // A question the turn waits on, or an error such as an answer cut off at the output limit: what
    // was said before it is no finished answer, and what follows can be.
    case 'user_input_request':
    case 'error':
      if (state.answering !== null) state.answering = 'open'
      return
    // Asked without waiting: the turn ends with the question open.
    case 'question_asked':
      if (state.answering !== null) state.answering = 'asked'
      return
    case 'assistant_message':
      if (event.parentToolCallId !== undefined || event.text.trim() === '') return
      if (event.questions !== undefined && state.answering !== null) state.answering = 'asked'
      else if (state.answering === 'open') state.answering = 'said'
      return
    case 'turn':
      if (event.state === 'completed' && state.answering === 'said') state.answerCame = true
      state.answering = null
  }
}

function nothingYet(state: TranscriptState): void {
  state.planCame = false
  state.answerCame = false
  state.answering = null
}
