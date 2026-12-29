import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { filesNamedIn } from '../agent-tools'
import { realOrResolved } from '../internal/real-path'
import { readingRule } from './reading-rules'

/** Claude Code's own answer whether it may read a file unasked: its first byte, or null. */
export interface ClaudeReadingQuery {
  readFile?(path: string, options: { maxBytes: number }): Promise<unknown>
}

/** Rules put backslashes before some characters, more or fewer by who wrote them. */
const plain = (rule: string): string => rule.replaceAll('\\', '')

/** Whether one of Claude's rules lets it read a file: one for all files, or for a folder it is in. */
function isRuled(path: string, rules: ReadonlySet<string>): boolean {
  const folder = dirname(path)
  return (
    rules.has('Read') ||
    rules.has(plain(readingRule(folder))) ||
    (folder !== path && isRuled(folder, rules))
  )
}

/**
 * The files a BroCrew tool is given that Claude would ask for before reading them. One that is not
 * there is left to the tool, which says so. Claude Code's answer leaves out what a rule lets it
 * read, so its rules are looked at first; as there, the path given and the real one both count.
 */
export async function filesToAskFor(
  input: Readonly<Record<string, unknown>>,
  cwd: string,
  rules: ReadonlySet<string>,
  query: ClaudeReadingQuery | null,
): Promise<string[]> {
  const plainRules = new Set([...rules].map(plain))
  const named = [...new Set(filesNamedIn(input).map((path) => resolve(cwd, path)))]
  const free = await Promise.all(
    named.map(
      async (path) =>
        !existsSync(path) ||
        [path, realOrResolved(path)].every((one) => isRuled(one, plainRules)) ||
        ((await query?.readFile?.(path, { maxBytes: 1 })) ?? null) !== null,
    ),
  )
  return named.filter((_, at) => !free[at])
}
