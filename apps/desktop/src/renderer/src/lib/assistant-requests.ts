import { ORDINALS } from './persons-queue-rows'

/** What the assistant was asked for; `null` for anything it doesn't know. */
export type AssistantRequest =
  | { readonly is: 'who-needs-me' | 'settings' }
  | { readonly is: 'open' | 'pick' | 'stop-number'; readonly number: number }
  /** `name` is an agent's own name where one is known by it, else what was said. */
  | { readonly is: 'stop'; readonly name: string }
  | { readonly is: 'stop-whom' | 'stop-everyone' }
  /** More follows the name, such as "when it is done": not a stop for now. */
  | { readonly is: 'stop-later'; readonly name: string }
  | { readonly is: 'tell'; readonly name: string; readonly words: string }
  | { readonly is: 'tell-whom' | 'nothing-to-tell'; readonly name: string }
  | { readonly is: 'answer'; readonly words: string }
  | null

/** As dictation writes a number down. */
const COUNTED = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

const WHO = /^(who|what)( is|s)? (needs|need|needing|waiting|waits)( for| on)? me( now)?$/
const NUMBERED = /^(?:the |number )*(\w+)(?: one)?$/
const EVERYONE = /^(everyone|everybody|everything|all|all agents|them all|all of them)$/

const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[\p{M}'’]/gu, '')
    .toLowerCase()
    .replace(/[\s\p{P}]+/gu, ' ')
    .trim()

function numberIn(words: string): number | null {
  const which = NUMBERED.exec(words)?.[1]
  if (which === undefined) return null
  const digits = /^(\d+)(st|nd|rd|th)?$/.exec(which)?.[1]
  const number = digits
    ? Number(digits)
    : Math.max((ORDINALS as readonly string[]).indexOf(which), COUNTED.indexOf(which)) + 1
  return number > 0 ? number : null
}

/** Parts `text` after a known name, the longest that fits; the rest is as it was written. */
function nameThen(text: string, names: readonly string[]): { name: string; rest: string } | null {
  let best: { name: string; rest: string; length: number } | null = null
  for (const name of names) {
    const wanted = plain(name)
    if (wanted === '' || wanted.length <= (best?.length ?? 0)) continue
    for (const { index, 0: word } of text.matchAll(/\S+/g)) {
      const end = index + word.length
      const read = plain(text.slice(0, end))
      if (read === wanted) best = { name, rest: text.slice(end).trim(), length: wanted.length }
      if (read.length >= wanted.length) break
    }
  }
  return best
}

/** Two agents of one name are one name here; which of their conversations is asked later. */
export const isNamed = (name: string, asked: string): boolean => plain(name) === plain(asked)

/**
 * Reads what a person typed or said, whatever the case, the punctuation or the accents. Words meant
 * for an agent come back as they were written.
 */
export function assistantRequest(text: string, names: readonly string[]): AssistantRequest {
  const words = plain(text).replace(/^please | please$/g, '')
  if (WHO.test(words)) return { is: 'who-needs-me' }
  if (/^(open )?(the )?settings$/.test(words)) return { is: 'settings' }
  const [first = ''] = words.split(' ', 1)
  const after = words.slice(first.length + 1)
  // Where the words after the first one begin, in the text as it was written.
  const said = text.replace(/^\s*(please\s+)?\S+\s*/i, '')
  switch (first) {
    case 'open': {
      const number = numberIn(after)
      return number === null ? null : { is: 'open', number }
    }
    case 'stop': {
      if (after === '') return { is: 'stop-whom' }
      if (EVERYONE.test(after)) return { is: 'stop-everyone' }
      const known = nameThen(said, names)
      if (known !== null)
        return /^(now|please| )*$/.test(plain(known.rest))
          ? { is: 'stop', name: known.name }
          : { is: 'stop-later', name: known.name }
      const number = numberIn(after)
      return number === null
        ? { is: 'stop', name: said.replace(/[\s\p{P}]+$/u, '') }
        : { is: 'stop-number', number }
    }
    case 'tell': {
      const known = nameThen(said, names)
      if (known === null) return { is: 'tell-whom', name: said.split(/\s/, 1)[0] ?? '' }
      const { name, rest } = known
      return rest === '' ? { is: 'nothing-to-tell', name } : { is: 'tell', name, words: rest }
    }
    case 'answer':
      return { is: 'answer', words: said.replace(/^[:,]\s*/, '') }
    default: {
      const number = numberIn(words)
      return number === null ? null : { is: 'pick', number }
    }
  }
}
