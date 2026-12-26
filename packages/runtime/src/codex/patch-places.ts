import { resolve } from 'node:path'
import { eachAddedOrReplaced } from '../whether-a-file-is-there'
import type { PatchTarget } from './patch-targets'

/** Whether the file may take another's place; a new spelling of its own name doesn't. */
const mayTakeAPlace = ({ status, path, oldPath }: PatchTarget): boolean =>
  status === 'added' || (status === 'renamed' && path.toLowerCase() !== oldPath?.toLowerCase())

/**
 * Codex says `add` for every file written whole and `move_path` for every rename, also where another
 * file stands there, which it overwrites.
 */
export async function withPlacesLookedAt(
  targets: readonly PatchTarget[],
  cwd: string,
): Promise<readonly PatchTarget[]> {
  const asked = targets.filter(mayTakeAPlace)
  if (asked.length === 0) return targets
  const seen = await eachAddedOrReplaced(asked.map(({ path }) => resolve(cwd, path)))
  return targets.map((target) => {
    const at = asked.indexOf(target)
    if (at === -1) return target
    if (target.status === 'added') return { ...target, status: seen[at]! }
    return seen[at] === 'replaced' ? { ...target, takesItsPlace: true } : target
  })
}
