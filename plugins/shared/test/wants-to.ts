import { expect } from 'vitest'
import { WANTS_TO_META, type ToolDefinition } from '../tool-dispatch.js'

/** Every tool says what it does in one short line, and no words are left without a tool. */
export function expectPlainWords(
  definitions: readonly ToolDefinition[],
  words: Readonly<Record<string, string>>,
): void {
  const said = definitions.map(({ name, _meta }) => [name, _meta?.[WANTS_TO_META]])
  expect(Object.fromEntries(said)).toEqual(words)
  // BroCrew leaves out what doesn't fit the title of a question.
  for (const [name, one] of Object.entries(words)) expect(one, name).toMatch(/^[a-z][^\n.]{0,79}$/)
}
