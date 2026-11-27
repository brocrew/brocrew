import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * The path the filesystem agrees with, or the path itself when nothing is there to resolve.
 *
 * 🔴 **`realpathSync.native`** (371): both spellings resolve symlinks; only the native one
 * canonicalises CASE. Measured on this machine's APFS volume, uid 501, with `<tmp>/Root/pkg` on
 * disk:
 *
 *   | asked for          | `realpathSync`      | `realpathSync.native` |
 *   |--------------------|---------------------|-----------------------|
 *   | `<tmp>/root/pkg`   | `…/root/pkg`        | **`…/Root/pkg`**      |
 *
 * ⛔ **So the plain one hands back the caller's own case**, and a comparison against a real
 * spelling then answers *not inside* for a directory APFS says is the same one. (It was a hole in
 * the cwd wall `726` removed; it still matters to the documents writer's own placement.)
 */
export function realPathOrResolved(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}
