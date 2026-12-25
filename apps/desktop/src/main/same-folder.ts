import { isInside } from '@brobot2/shared/paths'
import { statSync } from 'node:fs'
import { resolve, win32 } from 'node:path'

/** `path` resolved, and case-blind where the system's disks usually are (macOS, Windows). */
export function folded(path: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return workspaceKeySpelling(path, platform)
  return platform === 'darwin' ? resolve(path).toLowerCase() : resolve(path)
}

/**
 * On Windows, win32-resolved and lowercased so C:/Work/, C:\Work\ and c:\work share one key
 * (owner records, the presence pipe).
 */
export function workspaceKeySpelling(
  folder: string,
  platform: NodeJS.Platform = process.platform,
): string {
  return platform === 'win32' ? win32.resolve(folder).toLowerCase() : folder
}

/** Spelling alone, no disk. */
export function samePath(
  a: string,
  b: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return folded(a, platform) === folded(b, platform)
}

export function insideBySpelling(
  path: string,
  folder: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return isInside(folder, path, { orSame: false, platform })
}

/**
 * Uses bigint because NTFS file ids can exceed 53 bits. Falls back to samePath when either
 * path can't be statted or reports file id 0.
 */
export function sameFolder(a: string, b: string): boolean {
  const identity = (path: string): string | null => {
    try {
      const seen = statSync(path, { bigint: true })
      return seen.ino === 0n ? null : `${String(seen.dev)}:${String(seen.ino)}`
    } catch {
      return null
    }
  }
  const one = identity(a)
  const two = identity(b)
  if (one !== null && two !== null) return one === two
  return samePath(a, b)
}
