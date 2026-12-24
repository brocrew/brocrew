import { stripVTControlCharacters } from 'node:util'

/** The end of what a program printed, for a person to read; undefined when it printed nothing. */
export const whatItPrinted = (output: string): string | undefined =>
  stripVTControlCharacters(output).trim().slice(-2_000) || undefined
