import type { ToolAnswer, ToolAnswerPart } from '../../../shared/runtime-ipc'

export function answerAbsence(answer: ToolAnswer | null, canAsk: boolean): string | null {
  if (!canAsk) {
    return 'Answer no longer kept; its row is.'
  }
  if (answer === null) return 'This app is not holding the answer to this one.'
  // A receipt with no words is a fact about the answer; a null answer is about this app.
  if (answer.parts.length === 0) return 'The receipt arrived and carried no words.'
  return null
}

/**
 * Shown instead of the answer button when the answer cannot be read. Names no length:
 * the summary bound lives in @brobot2/runtime.
 */
export const ANSWER_NOT_HELD = 'This is the short form of what the tool answered.'

/**
 * Heads the row's summary when no answer is held. Says "short form" so it is not read
 * as the whole answer.
 */
export const SHORT_FORM_KEPT = 'The short form its row kept'

/** Named by position, not by whether the text parses as JSON. */
export function partHeading(index: number, total: number): string {
  if (index === 0) return 'What it said'
  if (total <= 2) return 'What it sent with it'
  return `What it sent with it (${index} of ${total - 1})`
}

/**
 * Objects and arrays only: a bare number or string has no layout to indent, and re-serialising
 * could respell it (1e2 becomes 100).
 * null means the part is shown as it arrived.
 */
export function asPrettyJson(text: string): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  try {
    return JSON.stringify(parsed, null, 2) ?? null
  } catch {
    // Indenting can push a very large document past the engine's string length limit.
    return null
  }
}

/** The newline join is this app's own, not necessarily what the model received. */
export function rawAnswer(answer: ToolAnswer): string {
  return answer.parts.map((part) => part.text).join('\n')
}

/** The head of a part is kept, so the note says the end is missing. */
export function partDroppedNote(dropped: number): string {
  return dropped === 1
    ? '1 further character was not kept'
    : `${dropped.toLocaleString()} further characters were not kept`
}

export function partsDroppedNote(dropped: number): string {
  return dropped === 1
    ? '1 further part of this answer was not kept'
    : `${dropped.toLocaleString()} further parts of this answer were not kept`
}

export function partSizeNote(part: ToolAnswerPart): string {
  // The size that arrived, not what is held, in code points like `dropped`.
  const whole = [...part.text].length + part.dropped
  return whole === 1 ? '1 character' : `${whole.toLocaleString()} characters`
}
