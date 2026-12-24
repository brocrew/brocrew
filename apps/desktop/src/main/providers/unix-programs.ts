import { readdirSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import type { ProviderProgramFrom } from '../../shared/runtime-ipc'

interface UnixProgramContext {
  readonly homedir: string
  readonly env: Readonly<Record<string, string | undefined>>
  readonly readText?: (path: string) => string | null
  readonly list?: (folder: string) => readonly string[]
}

/**
 * Where a Mac or Linux keeps a program besides its own installer's folder. A Finder-launched app has
 * launchd's short `PATH`, so the folders are named: Homebrew's, `/usr/local/bin`, the npm prefix
 * `~/.npmrc` sets and nvm's Node folders, then `PATH`. Order matters: the first that runs is used.
 */
export function unixCandidates(
  context: UnixProgramContext,
  onPath: readonly string[],
  name: string,
): { path: string; from: ProviderProgramFrom }[] {
  const npm = (folder: string) => ({
    path: posix.join(folder, 'bin', name),
    from: 'npm' as const,
  })
  const prefix = npmPrefixIn(context)
  return [
    { path: `/opt/homebrew/bin/${name}`, from: 'homebrew' },
    { path: `/usr/local/bin/${name}`, from: 'path' },
    ...(prefix === null ? [] : [npm(prefix)]),
    ...nvmFolders(context).map(npm),
    ...onPath.map((folder) => ({ path: posix.join(folder, name), from: 'path' as const })),
  ]
}

function npmPrefixIn(context: UnixProgramContext): string | null {
  const text = (context.readText ?? readTextHere)(posix.join(context.homedir, '.npmrc'))
  if (text === null) return null
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*prefix\s*=\s*(.+?)\s*$/.exec(line)
    if (match?.[1] === undefined) continue
    const prefix = match[1]
      .replace(/^~(?=\/|$)/, context.homedir)
      .replace(/^\$\{?HOME\}?/, context.homedir)
    return posix.isAbsolute(prefix) ? prefix : null
  }
  return null
}

/**
 * nvm's Node folders, the default one first: npm's global install lives under the Node that ran it,
 * and nvm keeps one per version. The default alias (`~/.nvm/alias/default`, a version or its
 * prefix) is the one a new terminal gets; the rest follow, newest Node first.
 */
function nvmFolders(context: UnixProgramContext): string[] {
  const root = context.env.NVM_DIR ?? posix.join(context.homedir, '.nvm')
  const versions = posix.join(root, 'versions', 'node')
  let names: readonly string[]
  try {
    names = (context.list ?? listHere)(versions)
  } catch {
    return []
  }
  const numbers = (name: string): number[] =>
    name
      .replace(/^v/, '')
      .split('.')
      .map((part) => Number.parseInt(part, 10) || 0)
  const newestFirst = [...names]
    .filter((name) => /^v\d/.test(name))
    .sort((a, b) => {
      const [x, y] = [numbers(a), numbers(b)]
      for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
        const step = (y[i] ?? 0) - (x[i] ?? 0)
        if (step !== 0) return step
      }
      return 0
    })
  const alias = ((context.readText ?? readTextHere)(posix.join(root, 'alias', 'default')) ?? '')
    .trim()
    .replace(/^v/, '')
  const isTheDefault = (name: string): boolean =>
    /^\d/.test(alias) && (name === `v${alias}` || name.startsWith(`v${alias}.`))
  return [
    ...newestFirst.filter(isTheDefault),
    ...newestFirst.filter((name) => !isTheDefault(name)),
  ].map((name) => posix.join(versions, name))
}

function readTextHere(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

function listHere(folder: string): readonly string[] {
  return readdirSync(folder)
}
