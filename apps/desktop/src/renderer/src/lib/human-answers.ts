import type {
  HumanAnswers,
  HumanFinalContext,
  HumanTurnAnswer,
} from '../../../shared/human-answer-contracts'
import type { TranscriptEvent } from '../../../shared/conversation-events'

import { humanPromptOf } from '../../../shared/human-turn-answer'

import type { AssistantItem } from './transcript-message-contracts'
import type { TranscriptState } from './transcript-state-contracts'

export function startHumanAnswer(
  answers: HumanAnswers,
  event: TranscriptEvent,
  ordinal: number,
): void {
  if (event.type === 'user_turn') {
    const prompt = humanPromptOf(event)
    answers.active = prompt === null ? null : { promptOrdinal: ordinal, prompt }
    if (
      prompt === null &&
      event.humanInitiated !== false &&
      event.attribution !== 'app_authored' &&
      (answers.latest === null || ordinal > answers.latest.promptOrdinal)
    ) {
      answers.latest = null
    }
    if (
      answers.active !== null &&
      (answers.latest === null || ordinal > answers.latest.promptOrdinal)
    ) {
      answers.latest = { ...answers.active, final: null }
    }
  } else if (
    event.type === 'provider_turn' ||
    event.type === 'reopened' ||
    (event.type === 'status' && (event.state === 'ended' || event.state === 'errored'))
  ) {
    answers.active = null
  }
}

/** Called with the exact item reconciled by this message, never by searching its words. */
export function finishHumanAnswer(
  state: Pick<TranscriptState, 'humanAnswers' | 'items' | 'seq'>,
  item: AssistantItem,
  event: Extract<TranscriptEvent, { type: 'assistant_message' }>,
  ordinal: number | undefined,
  at: number | undefined,
  context?: HumanFinalContext | null,
): void {
  const answers = state.humanAnswers
  ordinal ??= state.seq
  if (event.phase !== 'final' || event.parentToolCallId !== undefined || event.text.trim() === '')
    return
  const prompt = context === undefined ? answers.active : context
  if (prompt === null || ordinal <= prompt.promptOrdinal) return
  if (
    answers.latest?.promptOrdinal === prompt.promptOrdinal &&
    answers.latest.final !== null &&
    answers.latest.final.ordinal > ordinal
  )
    return
  for (const previous of state.items) {
    if (
      previous.kind === 'assistant' &&
      previous !== item &&
      previous.humanFinalPromptOrdinal === prompt.promptOrdinal
    )
      delete previous.humanFinal
  }
  item.humanFinal = true
  item.humanFinalPromptOrdinal = prompt.promptOrdinal
  const final = { text: event.text, ordinal, at: at ?? null }
  if ((answers.lastFinal?.final?.ordinal ?? -1) <= ordinal)
    answers.lastFinal = { promptOrdinal: prompt.promptOrdinal, prompt: prompt.prompt, final }
  if (answers.latest?.promptOrdinal !== prompt.promptOrdinal) return
  answers.latest.final = final
}

const copyAnswer = (answer: HumanTurnAnswer | null | undefined): HumanTurnAnswer | null =>
  answer == null ? null : { ...answer, final: answer.final === null ? null : { ...answer.final } }

/** `kept`: the last final answer known here. A reading that doesn't say its own gets the newer of the two it can tell. */
export function copyHumanAnswers(
  answers: HumanAnswers,
  kept?: HumanTurnAnswer | null,
): HumanAnswers {
  const { active, latest } = answers
  const known = latest?.final && latest.final.ordinal > (kept?.final?.ordinal ?? -1) ? latest : kept
  const lastFinal = answers.lastFinal === undefined ? known : answers.lastFinal
  return {
    active: active === null ? null : { ...active },
    latest: copyAnswer(latest),
    lastFinal: copyAnswer(lastFinal),
  }
}
