/**
 * Which recovery copies are kept and which are deleted: pruning, the retention receipt after a
 * successful start, and deleting a retained copy. Split out of checkpoint.ts as a pure move.
 */
import { join } from 'node:path'
import type { RetainedRecoveryCopy } from '../../shared/recovery-retention'
import type { HostGateVerdict } from '../one-host-gate'
import { newerVersion } from '../newer-version'
import type { BuildMigration } from './database-facts'
import { nodeFs, pathExists, readTextOrNull, writeAtomically, type RecoveryFs } from './files'
import {
  COPY_FILE,
  backupsDir,
  checkpointDir,
  gateFile,
  journalFile,
  isUuid,
  workspaceIdFile,
} from './layout'
import { removeCheckpointCopy, sweepDeletions } from './checkpoint-deletion'
import { CheckpointFailed } from './checkpoint-space'
import {
  type Checkpoint,
  couldBeOffered,
  foldersInBackups,
  hasPendingCapture,
  type InBackups,
  isIntact,
  listOfferable,
  ofThisWorkspace,
  readWorkspaceId,
  wholeness,
  type WorkspaceIdOnDisk,
} from './checkpoint-found'
import { errorMessage } from '@brobot2/runtime/wire-values'

const KEEP_NEWEST = 1

export interface PruneOptions {
  readonly ownership: HostGateVerdict
  readonly fs?: RecoveryFs
  readonly now?: () => number
  readonly warn?: (line: string) => void
  readonly currentAppVersion?: string
  readonly replacing?: boolean
  /** The new copy of a replacement, which stays. */
  readonly spare?: string
  /** Asked with the bytes the deletion would give back; `false` deletes none of them now. */
  readonly beforeDelete?: (estimatedFileBytes: number) => boolean | void | Promise<boolean | void>
}

export async function prune(
  userData: string,
  lineage: readonly BuildMigration[],
  options: PruneOptions,
): Promise<string[]> {
  if (options.ownership !== 'sole') {
    if (options.replacing)
      throw new CheckpointFailed('Another copy may have this workspace open.', false)
    return []
  }
  const fs = options.fs ?? nodeFs
  const warn = options.warn ?? ((line: string) => console.warn(line))
  const notThisTime = (why: string): string[] => {
    if (options.replacing) throw new CheckpointFailed(why, true)
    warn(`BroCrew kept every old recovery copy this time: ${why}`)
    return []
  }

  let folders: InBackups[]
  let workspace: WorkspaceIdOnDisk
  try {
    if ((await pathExists(gateFile(userData), fs)) || (await pathExists(journalFile(userData), fs)))
      return notThisTime('A restore is in progress.')
    folders = await foldersInBackups(userData, fs)
    workspace = await readWorkspaceId(userData, fs)
  } catch (error) {
    return notThisTime(errorMessage(error))
  }
  if (await hasPendingCapture(userData, folders, fs))
    return notThisTime('A recovery copy is waiting to finish.')
  const unread = folders.find(({ found }) => found.kind === 'unknown')
  if (unread !== undefined) {
    return notThisTime(`${checkpointDir(userData, unread.name)} could not be read.`)
  }
  if (workspace.kind === 'unreadable') {
    return notThisTime(`${workspaceIdFile(userData)} could not be read.`)
  }

  try {
    await readRetentionReceipt(userData, fs)
  } catch (error) {
    return notThisTime(errorMessage(error))
  }
  const whole: Checkpoint[] = []
  for (const checkpoint of workspace.kind === 'id' ? ofThisWorkspace(workspace.id, folders) : []) {
    if (
      options.currentAppVersion !== undefined &&
      newerVersion(checkpoint.manifest.madeBy.appVersion, options.currentAppVersion, true)
    ) {
      continue
    }
    if (!couldBeOffered(checkpoint, lineage)) continue
    const found = await wholeness(checkpoint, fs)
    if (found === 'unknown') return notThisTime(`${checkpoint.folder} could not be read.`)
    if (found === 'whole' || options.replacing) whole.push(checkpoint)
  }
  let candidates = whole
  const keepingOf = (copies: readonly Checkpoint[]): Set<string> => {
    if (options.replacing) return new Set<string>()
    // A copy made after compaction replaced the ones before it, even if their removal was cut short.
    if (copies[0]?.manifest.reason === 'after-compaction') return new Set([copies[0].manifest.id])
    const beforeMigration = copies.filter(({ manifest }) => manifest.reason === 'before-migration')
    const latest = beforeMigration.length > 0 ? beforeMigration : copies
    return new Set(latest.slice(0, KEEP_NEWEST).map(({ manifest }) => manifest.id))
  }
  const intact = new Set<string>()
  for (;;) {
    const keeping = keepingOf(candidates)
    if (candidates.every(({ manifest }) => keeping.has(manifest.id))) break
    const unchecked = candidates.find(
      ({ manifest }) => keeping.has(manifest.id) && !intact.has(manifest.id),
    )
    if (unchecked === undefined) break
    if (await isIntact(unchecked, fs)) intact.add(unchecked.manifest.id)
    else candidates = candidates.filter((checkpoint) => checkpoint !== unchecked)
  }
  const kept = keepingOf(candidates)
  const goes = candidates.filter(
    ({ manifest }) => !kept.has(manifest.id) && manifest.id !== options.spare,
  )

  const unfinished = options.replacing
    ? folders.filter(({ found }) => found.kind === 'unfinished' && found.marked)
    : []
  let removed: string[]
  try {
    removed = await sweepDeletions(userData, fs)
  } catch (error) {
    return notThisTime(errorMessage(error))
  }
  if (options.beforeDelete) {
    let bytes = 0
    for (const { folder } of goes) bytes += await heldBytes(folder, fs)
    for (const { name } of unfinished) {
      bytes +=
        (await fs.lstat(join(checkpointDir(userData, name), COPY_FILE)).catch(() => null))?.size ??
        0
    }
    if ((await options.beforeDelete(bytes)) === false) return removed
  }
  for (const { manifest } of goes) {
    const folder = checkpointDir(userData, manifest.id)
    try {
      await removeCheckpointCopy(userData, folder, fs)
      removed.push(manifest.id)
    } catch (error) {
      if (options.replacing) return notThisTime(errorMessage(error))
      warn(`BroCrew could not remove the old recovery copy in ${folder}: ${errorMessage(error)}`)
      return removed
    }
  }
  for (const { name } of unfinished) {
    await removeCheckpointCopy(userData, checkpointDir(userData, name), fs)
    removed.push(name)
  }
  return removed
}

/** The bytes a recovery copy's folder holds: its record names only some of its files. */
async function heldBytes(folder: string, fs: RecoveryFs): Promise<number> {
  let total = 0
  for (const name of await fs.readdir(folder)) {
    const path = join(folder, name)
    const found = await fs.lstat(path)
    total += found.isDirectory() ? await heldBytes(path, fs) : found.size
  }
  return total
}

const RETENTION_FILE = 'retention.json'
interface RetentionReceipt {
  readonly format: 'brocrew-recovery-retention'
  readonly version: 1
  readonly workspaceId: string
  readonly appVersion: string
  readonly checkpointId: string | null
  readonly successfulStarts: number
}

async function readRetentionReceipt(
  userData: string,
  fs: RecoveryFs,
): Promise<RetentionReceipt | null> {
  const path = join(backupsDir(userData), RETENTION_FILE)
  const text = await readTextOrNull(path, fs)
  if (text === null) return null
  const value = JSON.parse(text) as Partial<RetentionReceipt> | null
  const workspace = await readWorkspaceId(userData, fs)
  if (
    value?.format !== 'brocrew-recovery-retention' ||
    value.version !== 1 ||
    workspace.kind !== 'id' ||
    value.workspaceId !== workspace.id ||
    typeof value.appVersion !== 'string' ||
    value.appVersion.length === 0 ||
    !(
      value.checkpointId === null ||
      (typeof value.checkpointId === 'string' && isUuid(value.checkpointId))
    ) ||
    !Number.isSafeInteger(value.successfulStarts) ||
    (value.successfulStarts ?? -1) < 0
  ) {
    throw new Error('The recovery copy start record could not be read.')
  }
  return value as RetentionReceipt
}

export async function recordSuccessfulStart(
  userData: string,
  lineage: readonly BuildMigration[],
  options: PruneOptions,
): Promise<void> {
  if (options.ownership !== 'sole' || options.currentAppVersion === undefined) return
  const fs = options.fs ?? nodeFs
  if ((await pathExists(gateFile(userData), fs)) || (await pathExists(journalFile(userData), fs)))
    return
  const workspace = await readWorkspaceId(userData, fs)
  if (workspace.kind !== 'id') return
  const previous = await readRetentionReceipt(userData, fs)
  const newest = (await listOfferable(userData, lineage, fs))[0]
  const checkpointId = newest?.manifest.id ?? previous?.checkpointId ?? null
  const same =
    previous?.appVersion === options.currentAppVersion && previous.checkpointId === checkpointId
  if (same) return
  const receipt: RetentionReceipt = {
    format: 'brocrew-recovery-retention',
    version: 1,
    workspaceId: workspace.id,
    appVersion: options.currentAppVersion,
    checkpointId,
    successfulStarts: 1,
  }
  const path = join(backupsDir(userData), RETENTION_FILE)
  await writeAtomically(path, JSON.stringify(receipt) + '\n', fs)
}

export async function retainedCopyInfo(
  userData: string,
  lineage: readonly BuildMigration[],
  options: PruneOptions,
): Promise<RetainedRecoveryCopy | null> {
  const fs = options.fs ?? nodeFs
  await readRetentionReceipt(userData, fs)
  const copy = (await listOfferable(userData, lineage, fs)).find(
    ({ manifest }) =>
      options.currentAppVersion === undefined ||
      !newerVersion(manifest.madeBy.appVersion, options.currentAppVersion, true),
  )
  if (!copy) return null
  return {
    id: copy.manifest.id,
    appVersion: copy.manifest.madeBy.appVersion,
    bytes: await heldBytes(copy.folder, fs),
  }
}

export async function deleteRetainedCopy(
  userData: string,
  lineage: readonly BuildMigration[],
  id: string,
  options: PruneOptions,
): Promise<boolean> {
  if (options.ownership !== 'sole' || !isUuid(id)) return false
  const fs = options.fs ?? nodeFs
  try {
    if ((await pathExists(gateFile(userData), fs)) || (await pathExists(journalFile(userData), fs)))
      return false
    const folders = await foldersInBackups(userData, fs)
    if (await hasPendingCapture(userData, folders, fs)) return false
    if (folders.some(({ found }) => found.kind === 'unknown')) return false
    const receipt = await readRetentionReceipt(userData, fs)
    const workspace = await readWorkspaceId(userData, fs)
    if (workspace.kind !== 'id') return false
    const candidates = ofThisWorkspace(workspace.id, folders)
    const copy = candidates[0]
    if (
      !copy ||
      copy.manifest.id !== id ||
      !couldBeOffered(copy, lineage) ||
      (options.currentAppVersion !== undefined &&
        newerVersion(copy.manifest.madeBy.appVersion, options.currentAppVersion, true)) ||
      !(await isIntact(copy, fs))
    )
      return false
    const runningVersion = options.currentAppVersion ?? copy.manifest.madeBy.appVersion
    if (!receipt || receipt.appVersion !== runningVersion) return false
    await removeCheckpointCopy(userData, copy.folder, fs)
    return true
  } catch {
    return false
  }
}
