import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * realpathSync.native, because only it returns the on-disk case on a case-insensitive disk.
 * Plain realpathSync keeps the caller's case, so a later spelling comparison can answer not-inside.
 */
export function realPathOrResolved(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}
