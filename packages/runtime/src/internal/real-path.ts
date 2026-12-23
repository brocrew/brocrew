import { lstatSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

/**
 * Like realpath, but for a path that may not exist yet. Climbs to the deepest ancestor
 * that resolves, so a symlinked directory on the way is followed. A component is absent
 * only if lstat says ENOENT, ENOTDIR or ENAMETOOLONG; any other failure returns null,
 * not a lexical guess.
 */
export function realResolve(path: string): string | null {
  const absolute = resolve(path)
  let head = absolute
  const tail: string[] = []
  for (;;) {
    try {
      // `native` is the filesystem identity spelling: unlike the portable wrapper it does not
      // preserve a caller's case/normalisation alias on APFS before downstream containment compares.
      return join(realpathSync.native(head), ...[...tail].reverse())
    } catch {
      if (!isAbsentComponent(head)) return null
      const parent = dirname(head)
      if (parent === head) return absolute
      tail.push(basename(head))
      head = parent
    }
  }
}

/**
 * Whether two paths are one folder on disk, as when one of them reaches it through a link: one
 * folder has one device and file number. A folder that cannot be looked up is only itself.
 */
export function sameFolder(one: string, other: string): boolean {
  if (one === other) return true
  try {
    const first = statSync(one, { bigint: true })
    const second = statSync(other, { bigint: true })
    return first.ino !== 0n && first.ino === second.ino && first.dev === second.dev
  } catch {
    return false
  }
}

/** The real path, or the absolute spelling when it cannot be read. */
export function realOrResolved(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

/** lstat, not stat: stat follows the final component, so a dangling symlink looks absent. */
function isAbsentComponent(path: string): boolean {
  try {
    lstatSync(path)
    return false
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    // A name over the kernel limit cannot exist, so cannot be a link; callers pass arbitrary
    // strings.
    return code === 'ENOENT' || code === 'ENOTDIR' || code === 'ENAMETOOLONG'
  }
}
