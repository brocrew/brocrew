import { basename, join } from 'node:path'
import { errorCode, retrying, syncFolder, type RecoveryFs } from './files'
import { backupsDir, isUuid } from './layout'

const DELETING = 'deleting-'

/**
 * Removes one recovery copy: renamed first, so a deletion cut short leaves no folder that can be
 * offered or restored, then removed whole. `fs.rm` unlinks a link and never follows it.
 */
export async function removeCheckpointCopy(
  userData: string,
  folder: string,
  fs: RecoveryFs,
): Promise<void> {
  const removing = join(backupsDir(userData), `${DELETING}${basename(folder)}`)
  await retrying(() => fs.rm(removing, { recursive: true, force: true }))
  try {
    await retrying(() => fs.rename(folder, removing))
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return
    throw error
  }
  await syncFolder(backupsDir(userData), fs)
  await retrying(() => fs.rm(removing, { recursive: true, force: true }))
}

/** Takes one file or folder out of a copy being written, or retried. */
export async function removeCheckpointEntry(
  folder: string,
  name: string,
  fs: RecoveryFs,
): Promise<void> {
  await retrying(() => fs.rm(join(folder, name), { recursive: true, force: true }))
}

/** Finishes the deletions a crash cut short: only `deleting-<id>` folders directly in backups. */
export async function sweepDeletions(userData: string, fs: RecoveryFs): Promise<string[]> {
  let names: string[]
  try {
    names = await fs.readdir(backupsDir(userData))
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return []
    throw error
  }
  const left = names.filter(
    (name) => name.startsWith(DELETING) && isUuid(name.slice(DELETING.length)),
  )
  for (const name of left) {
    await retrying(() => fs.rm(join(backupsDir(userData), name), { recursive: true, force: true }))
  }
  return left.map((name) => name.slice(DELETING.length))
}
