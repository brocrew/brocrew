import { isInside } from '@brobot2/shared/paths'
import { lstat, realpath } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { StorageFailure, isMissingStoragePath } from './failure'

async function seenRealpath(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    if (isMissingStoragePath(error)) throw new StorageFailure('unavailable')
    throw error
  }
}

/** A missing target after its successful stat is incomplete coverage, not an optional absent root. */
export async function checkedStoragePath(
  path: string,
  boundary: string,
  canonicalBoundary: string,
): Promise<string> {
  const rel = relative(resolve(boundary), resolve(path))
  let at = resolve(canonicalBoundary)
  const rootStat = await lstat(at)
  if (rootStat.isSymbolicLink()) throw new StorageFailure('linked-path')
  const canonicalRoot = await seenRealpath(at)
  at = canonicalRoot
  for (const segment of rel ? rel.split(sep) : []) {
    at = join(at, segment)
    const stat = await lstat(at)
    if (stat.isSymbolicLink()) throw new StorageFailure('linked-path')
  }
  const actual = await seenRealpath(at)
  if (!isInside(canonicalRoot, actual)) throw new StorageFailure('outside-data')
  return actual
}
