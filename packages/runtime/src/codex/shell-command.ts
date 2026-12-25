/** Each shell's flags up to its command: plain ones that change nothing it does, then the run flag. */
const POSIX = /^(?:-[li] )*-l?c$/
const POWERSHELL = /^(?:-(?:noprofile|nologo|noninteractive) )*-command$/i
const SHELLS: Readonly<Record<string, RegExp>> = {
  bash: POSIX,
  zsh: POSIX,
  sh: POSIX,
  pwsh: POWERSHELL,
  powershell: POWERSHELL,
  cmd: /^\/c$/i,
}

/**
 * What a shell was asked to run, without the shell: `git status` for `/bin/zsh -lc 'git status'`.
 * Undefined unless the whole text is one shell, plain flags and one command. Which file the shell's
 * name stands for is not looked at; the opened card shows it.
 */
export function commandInItsShell(command: string): string | undefined {
  const words = wordsOf(command)
  const script = words?.at(-1)?.trim()
  if (words === undefined || !script) return undefined
  const shell = words[0]
    ?.split(/[\\/]/)
    .at(-1)
    ?.replace(/\.exe$/i, '')
    .toLowerCase()
  const flags = shell !== undefined && Object.hasOwn(SHELLS, shell) ? SHELLS[shell] : undefined
  return flags?.test(words.slice(1, -1).join(' ')) ? script : undefined
}

/** Codex joins a command's words with a POSIX shell's quoting, on Windows too. */
function wordsOf(command: string): string[] | undefined {
  const words: string[] = []
  let rest = command.trim()
  while (rest !== '') {
    const word = /^(?:'[^']*'|"(?:[^"\\]|\\.)*"|\\.|[^\s'"\\])+/s.exec(rest)?.[0]
    if (word === undefined) return undefined
    words.push(
      word.replace(
        /'([^']*)'|"((?:[^"\\]|\\.)*)"|\\(.)/gs,
        (_, single?: string, double?: string, escaped?: string) =>
          single ?? double?.replace(/\\([$`"\\])/g, '$1') ?? escaped ?? '',
      ),
    )
    const after = rest.slice(word.length)
    if (after !== '' && !/^\s/.test(after)) return undefined
    rest = after.trimStart()
  }
  return words
}
