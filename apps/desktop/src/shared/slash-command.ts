/**
 * How the CLI reads a slash command, for the host's decision to send a person's command as typed and
 * for the composer's warning before Send. One parser, so the two cannot drift apart.
 */

/** The rule covers `/<name>` commands; `$` skills are not in its scope. */
export const THE_SLASH = '/'

/**
 * The CLI's own test for a command name: a letter, digit or `_`, then only letters, digits, `:`, `_`
 * and `-`.
 *
 * It is what "shaped like a command" means when no list can be had, so a path, whose "name" carries
 * a further `/`, is never one. It is not the CLI's whole question: an unknown name that passes this
 * is still sent as a prompt when `/<name>` exists on disk (`/tmp is full`), which a host cannot ask
 * of the child's filesystem.
 */
export const LOOKS_LIKE_A_COMMAND = /^[a-zA-Z0-9_][a-zA-Z0-9:_-]*$/

/**
 * The CLI's marker for an MCP prompt, which follows the name as a separate word: the CLI joins it
 * back onto the name when the arguments are that marker, or start with it and a space.
 */
const MCP_MARK = '(MCP)'

/** What a message's first word names, as the CLI reads it. */
export interface NamedCommand {
  /** What the CLI looks the command up by: the first word, with ` (MCP)` joined back on. */
  readonly name: string
  /** The first word alone, which is what {@link LOOKS_LIKE_A_COMMAND} is asked of. */
  readonly base: string
  /** The first argument, or `null`: what the CLI's plugin retry joins on (`base:sub`). */
  readonly sub: string | null
}

/**
 * The command a message's first word names, as the CLI reads it, or `null`.
 *
 * Trimmed first, then the slash: the CLI trims the input before it looks for the slash, so a
 * leading space does not stop a command. The name runs to the first whitespace; what follows is the
 * command's arguments and travels with it.
 */
export function theCommandItNames(text: string): NamedCommand | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith(THE_SLASH)) return null
  const rest = trimmed.slice(THE_SLASH.length)
  const end = rest.search(/\s/)
  const base = end === -1 ? rest : rest.slice(0, end)
  if (base === '') return null
  const args = end === -1 ? '' : rest.slice(end + 1).trim()
  const mcp =
    args === MCP_MARK || (args.startsWith(MCP_MARK) && /\s/.test(args.charAt(MCP_MARK.length)))
  const sub = mcp || args === '' ? null : (args.split(/\s/)[0] ?? null)
  return { name: mcp ? `${base} ${MCP_MARK}` : base, base, sub }
}

export const THE_COMPACTION = 'compact'

/** Whether the words are a typed `/compact`, with or without instructions after it. */
export const asksToCompact = (text: string): boolean =>
  theCommandItNames(text)?.base === THE_COMPACTION

/**
 * Whether a published list names the command, by name or alias, or through the CLI's plugin retry:
 * an unknown name with arguments is looked up as `name:first-argument` (`/myplugin review` runs
 * `myplugin:review`).
 */
export function isOnTheList(
  named: NamedCommand,
  commands: readonly { readonly name: string; readonly aliases?: readonly string[] }[],
): boolean {
  const on = (name: string): boolean =>
    commands.some((command) => command.name === name || (command.aliases ?? []).includes(name))
  return on(named.name) || (named.sub !== null && on(`${named.base}:${named.sub}`))
}
