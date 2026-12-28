import { ORDINALS } from './persons-queue-rows'

/** What the assistant was asked for; `null` for anything it doesn't know. */
export type AssistantRequest =
  { readonly is: 'who-needs-me' } | { readonly is: 'open'; readonly number: number } | null

/** As dictation writes a number down. */
const COUNTED = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

const WHO = /^(who|what)( is|s)? (needs|need|needing|waiting|waits)( for| on)? me( now)?$/
const OPEN = /^(?:please )?open (?:the |number )*(\w+)(?: one)?(?: please)?$/

/** Reads what a person typed or said, whatever the case, the punctuation or the accents. */
export function assistantRequest(text: string): AssistantRequest {
  const words = text
    .normalize('NFD')
    .replace(/[\p{M}'’]/gu, '')
    .toLowerCase()
    .replace(/[\s\p{P}]+/gu, ' ')
    .trim()
  if (WHO.test(words)) return { is: 'who-needs-me' }
  const which = OPEN.exec(words)?.[1]
  if (which === undefined) return null
  const digits = /^(\d+)(st|nd|rd|th)?$/.exec(which)?.[1]
  const number = digits
    ? Number(digits)
    : Math.max((ORDINALS as readonly string[]).indexOf(which), COUNTED.indexOf(which)) + 1
  return number > 0 ? { is: 'open', number } : null
}
