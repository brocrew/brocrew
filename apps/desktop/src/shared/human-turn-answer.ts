import type { HumanAnswers, HumanTurnAnswer, UserTurnEvent } from './human-answer-contracts'

import { theMessagesOf } from './runtime-ipc'
import { asksToCompact } from './slash-command'

function humanMessagesOf(event: UserTurnEvent) {
  return theMessagesOf(event).filter(
    (part) =>
      part.humanInitiated === true &&
      part.attribution === undefined &&
      part.relayedFrom === undefined &&
      part.work === undefined &&
      part.appNotice === undefined,
  )
}

/** Only the host's observed person stamp counts; old unmarked rows make no new claim. */
export function humanPromptOf(event: UserTurnEvent): string | null {
  const human = humanMessagesOf(event)
  return human.length === 0 ? null : human.map((part) => part.text).join('\n\n')
}

export function firstHumanMessageOf(event: UserTurnEvent): string | null {
  return humanMessagesOf(event)[0]?.text ?? null
}

/**
 * The newest answer, unless the latest message got none: an older one would read as its answer.
 * Compacting asks for none.
 */
export function standingAnswerOf({ latest, lastFinal }: HumanAnswers): HumanTurnAnswer | null {
  const gotNone = latest?.final === null && latest.unanswered === true
  return gotNone && !asksToCompact(latest.prompt) ? null : (lastFinal ?? null)
}
