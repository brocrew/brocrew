import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { isHomeOrAbove, realPath, safeStat } from './instruction-io'

/**
 * The directories a repository convention layer is read from: the nearest `.git` root through the
 * cwd (no root means the cwd alone), outermost to innermost. `from` is the agent's own folder when the
 * app chose the cwd inside it, and is the root then. Which file each directory supplies is
 * the adapter's own convention, passed to {@link conventionFileIn}.
 *
 * The home boundary is the same one the project instruction walk uses: a `.git` at or above `$HOME`
 * must not open a door that walk closed, so the result is filtered by {@link isHomeOrAbove} on both
 * spellings and a home that is itself a repository yields only the directories below it.
 */
export function repositoryConventionChain(cwd: string, home = homedir(), from?: string): string[] {
  const homeResolved = resolve(home)
  const homeReal = realPath(homeResolved)
  const start = resolve(cwd)
  // 1. The nearest `.git`, walking up. `.git` is a FILE in a worktree and a directory in an
  // ordinary clone, so existence is the test rather than `isDirectory()`: a directory test finds no
  // root inside a worktree.
  let root: string | null = from === undefined ? null : resolve(from)
  for (let dir = start; root === null;) {
    if (safeStat(join(dir, '.git')) !== null) {
      root = dir
      break
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  // 2. Root through cwd, outermost first — or the cwd alone when there is no root.
  const chain: string[] = []
  for (let dir = start; ;) {
    chain.unshift(dir)
    if (root === null || dir === root) break
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return chain.filter(
    (dir) => !isHomeOrAbove(dir, homeResolved) && !isHomeOrAbove(realPath(dir), homeReal),
  )
}

/**
 * At most one file per directory: the first of the adapter's `names` that exists. An earlier name
 * that exists shadows a later one even when empty, because the candidate is chosen before its
 * content is read.
 */
export function conventionFileIn(dir: string, names: readonly string[]): string | null {
  for (const name of names) {
    const path = join(dir, name)
    if (safeStat(path) !== null) return path
  }
  return null
}
