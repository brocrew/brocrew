/** Ends in a stop, question mark, exclamation mark or ellipsis, before any closing quote. */
export const ENDS_A_SENTENCE = /[.!?…]["'”’)]*$/u

/** The words ending in a stop, so another sentence can follow them. */
export function aSentence(words: string): string {
  const trimmed = words.trimEnd()
  return ENDS_A_SENTENCE.test(trimmed) ? trimmed : `${trimmed}.`
}
