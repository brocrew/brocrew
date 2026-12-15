import { freeBytesOn } from '../archive/native-file'
import type { HostGateVerdict } from '../one-host-gate'
import { inWords } from '../../shared/byte-words'
import {
  CheckpointFailed,
  CheckpointNoRoom,
  prune,
  captureCheckpoint,
  type CapturedCheckpoint,
  type Checkpoint,
  type MakeCheckpointOptions,
} from './checkpoint'
import type { BuildMigration } from './database-facts'
import type { RecoveryFs } from './files'

interface ReplacementOptions {
  readonly userData: string
  readonly ownership: HostGateVerdict
  readonly appVersion: string
  readonly fs?: RecoveryFs
  readonly freeBytes?: (path: string) => number | null
  readonly signal?: AbortSignal
}

/**
 * A replacement never leaves a moment without a copy: the old ones go only once the new one is
 * complete, and a new one that could not be made leaves them where they were.
 */
export async function finishReplacement(
  captured: CapturedCheckpoint,
  options: ReplacementOptions,
  lineage: readonly BuildMigration[],
): Promise<Checkpoint> {
  const made = await captured.finish()
  try {
    await prune(options.userData, lineage, {
      ownership: options.ownership,
      currentAppVersion: options.appVersion,
      fs: options.fs,
      replacing: true,
      spare: made.manifest.id,
    })
  } catch (error) {
    console.warn('BroCrew could not remove its replaced recovery copies:', error)
  }
  return made
}

export async function captureAfterCompaction(
  options: Omit<MakeCheckpointOptions, 'reason' | 'beforeCopy'>,
  lineage: readonly BuildMigration[],
): Promise<Checkpoint> {
  const captured = await captureCheckpoint({ ...options, reason: 'after-compaction' })
  return finishReplacement(captured, options, lineage)
}

/**
 * Admission uses the output's existing budget, with its margin already applied once. Nothing is
 * deleted here. `countingOldCopies` counts what the replaced copies give back afterwards, for a copy
 * that is written compressed beside them; it answers that number.
 */
export async function prepareCheckpointReplacement(
  options: ReplacementOptions,
  lineage: readonly BuildMigration[],
  neededBytes: number,
  countingOldCopies = false,
): Promise<number> {
  if (!Number.isSafeInteger(neededBytes) || neededBytes <= 0)
    throw new CheckpointFailed(
      'BroCrew could not determine the space needed for the new recovery data.',
      true,
    )
  const { userData } = options
  const freeBytes = options.freeBytes ?? freeBytesOn
  options.signal?.throwIfAborted()
  let comingBack = 0
  await prune(userData, lineage, {
    ownership: options.ownership,
    currentAppVersion: options.appVersion,
    fs: options.fs,
    replacing: true,
    beforeDelete: (estimatedFileBytes) => {
      options.signal?.throwIfAborted()
      const free = freeBytes(userData)
      if (free === null)
        throw new CheckpointFailed(
          'BroCrew could not determine the free space. Existing recovery files were kept.',
          true,
        )
      comingBack = countingOldCopies ? estimatedFileBytes : 0
      if (free + comingBack < neededBytes)
        throw new CheckpointFailed(
          `BroCrew needs about ${inWords(neededBytes - free - comingBack)} more space to replace its recovery copy. Existing recovery files were kept.`,
          true,
          { cause: new CheckpointNoRoom(neededBytes - comingBack, free) },
        )
      return false
    },
  })
  options.signal?.throwIfAborted()
  return comingBack
}
