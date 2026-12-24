import { stripVTControlCharacters } from 'node:util'

const MOST = 2_000
/** Shorter values are settings such as `1` or `true`, whatever their name says. */
const A_KEY_IS_AT_LEAST = 8
const NAMES_A_KEY = /key|token|secret|password/i
const LOOKS_LIKE_A_KEY =
  /\b(?:sk|pk|rk|gh[a-z]|github_pat|xox[a-z])[-_][\w-]{8,}|(?<=bearer\s+)\S+/gi

/**
 * The end of what a program printed as it failed, for a person to read: without the keys it was
 * started with and anything else that looks like one. Undefined when it printed nothing.
 */
export function whatItPrinted(
  output: string,
  env: NodeJS.ProcessEnv,
  key?: string,
): string | undefined {
  const keys = Object.entries(env).flatMap(([name, value]) => (NAMES_A_KEY.test(name) ? value : []))
  let text = stripVTControlCharacters(output)
  for (const one of [key, ...keys])
    if (one !== undefined && one.length >= A_KEY_IS_AT_LEAST) text = text.replaceAll(one, '…')
  return text.replace(LOOKS_LIKE_A_KEY, '…').trim().slice(-MOST) || undefined
}
