import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Provider } from '@brobot2/shared'
import { readingATurn, type TurnAsked } from '../../src/main/archive/turn-as-sent'
import type { TurnAsSent } from '../../src/shared/turn-as-sent'

/** Reading a provider's own file for the turn as sent: the scratch fixtures and the readers the two turn-reader tests share. */
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'turn-as-sent')
export const lines = (name: string): string[] =>
  readFileSync(join(FIXTURES, name), 'utf8')
    .split('\n')
    .filter((line) => line !== '')

/** Every line, until the reading has its turn. */
export function read(provider: Provider, all: readonly string[], asked: TurnAsked): TurnAsSent {
  const reading = readingATurn(provider, asked)
  for (const line of all) if (reading.line(line) === 'done') break
  return reading.answer()
}

export const FIRST = 'W4157-PERSON Please plan the next release.'
export const NOTE = 'W4157-NOTE Should the notes cover the beta features?'

export type Json = Record<string, unknown>
export const isJson = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * ⚑ A file's lines, the message carrying `words` given `to(text)` as its text instead — Claude
 * Code's `user` record, or Codex's user block — and every other line as it was.
 */
export function rewritten(
  provider: Provider,
  all: readonly string[],
  words: string,
  to: (text: string) => string,
): string[] {
  return all.map((line) => {
    const record = JSON.parse(line) as unknown
    if (!isJson(record)) return line
    if (provider === 'claude') {
      const message = record['message']
      if (record['type'] !== 'user' || !isJson(message)) return line
      const content = message['content']
      if (typeof content !== 'string' || !content.includes(words)) return line
      return JSON.stringify({ ...record, message: { ...message, content: to(content) } })
    }
    const payload = record['payload']
    if (record['type'] !== 'response_item' || !isJson(payload) || payload['role'] !== 'user') {
      return line
    }
    const content = Array.isArray(payload['content']) ? (payload['content'] as unknown[]) : []
    let changed = false
    const blocks = content.map((block) => {
      if (!isJson(block) || block['type'] !== 'input_text') return block
      const text = block['text']
      if (typeof text !== 'string' || !text.includes(words)) return block
      changed = true
      return { ...block, text: to(text) }
    })
    return changed ? JSON.stringify({ ...record, payload: { ...payload, content: blocks } }) : line
  })
}

/** The text a fixture's message carrying `words` was handed over with, exactly. */
export function sentIn(provider: Provider, all: readonly string[], words: string): string {
  let found: string | null = null
  rewritten(provider, all, words, (text) => {
    found ??= text
    return text
  })
  if (found === null) throw new Error(`no message carries ${words}`)
  return found
}
