import { stripVTControlCharacters } from 'node:util'

const MOST = 2_000

/** The end of what a program printed, for a person to read; undefined when it printed nothing. */
export function whatItPrinted(output: string): string | undefined {
  const said = stripVTControlCharacters(output).trim()
  if (said.length <= MOST) return said || undefined
  const end = said.slice(-MOST)
  // From the start of a line, where there is one.
  return end.slice(end.indexOf('\n') + 1)
}
