import { lstatSync, readdirSync } from 'node:fs'
import type { Stats } from 'node:fs'
import { join } from 'node:path'
import type { GitFolder } from './unsaved-work'

/** A new link to a file elsewhere changes its ctime, so a linked file goes by what was last written. */
export const changedAt = (one: Stats): number =>
  Math.max(one.mtimeMs, one.isFile() && one.nlink > 1 ? 0 : one.ctimeMs)

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code

export interface Inside {
  readonly repositories: GitFolder[]
  /** Files Windows runs as they are, without keeping the folder they are in. */
  readonly programs: string[]
}
const PROGRAM = /\.(exe|com|scr|dll|ocx|node|pyd|so)$/i

/**
 * What has to be asked about before an item goes. `goOn` sees all that is in it, the item first, and
 * ends the look by answering false: that is `recent`. A link is looked at and never followed, and
 * another disk mounted inside is not entered: that is `unsure`. `holds` is told the names in each folder.
 */
export function lookThrough(
  item: string,
  disk: number,
  goOn: (one: Stats, path: string) => boolean,
  holds: (names: readonly string[]) => void = () => {},
): 'recent' | 'unsure' | Inside {
  const found: GitFolder[] = []
  const programs: string[] = []
  const left = [item]
  try {
    while (left.length > 0) {
      const path = left.pop()!
      const one = lstatSync(path)
      if (!goOn(one, path)) return 'recent'
      if (one.isFile() && PROGRAM.test(path)) programs.push(path)
      if (!one.isDirectory()) continue
      if (one.dev !== disk) return 'unsure'
      const names = readdirSync(path)
      holds(names)
      if (names.includes('.git')) found.push({ path, bare: false })
      // A repository without files of its own, a submodule's inside `.git` included.
      else if (['HEAD', 'objects', 'refs'].every((name) => names.includes(name)))
        if (!found.some((repo) => join(repo.path, '.git') === path))
          found.push({ path, bare: true })
      for (const name of names) left.push(join(path, name))
    }
  } catch (error) {
    // Something went away while it was read: a program is at work there.
    return codeOf(error) === 'ENOENT' ? 'recent' : 'unsure'
  }
  return { repositories: found, programs }
}
