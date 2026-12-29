import { isInside } from '@brobot2/shared/paths'
import { storageReason } from './failure'
import { statfs } from 'node:fs/promises'
import {
  OVERVIEW_PART_IDS,
  type StorageError,
  type StorageOverview,
  type StoragePart,
  type StoragePartId,
} from '../../shared/storage'
import { macRoom, usableFreeBytes } from './disk-room'

/** The free room a person can use, as the Storage page writes it. */
export function storageFreeBytes(path: string): Promise<number | null> {
  return usableFreeBytes(
    () => plainFreeBytes(path),
    () => macRoom(path),
  )
}

export async function plainFreeBytes(path: string): Promise<number | null> {
  try {
    const fs = await statfs(path)
    return fs.bavail * fs.bsize
  } catch {
    return null
  }
}

export function failedOverview(error: StorageError): StorageOverview {
  return {
    totalBytes: 0,
    freeBytes: null,
    measuredAt: Date.now(),
    parts: OVERVIEW_PART_IDS.filter((id) => id !== 'other-workspaces').map((id) => ({
      id,
      bytes: null,
      partial: true,
      error,
    })),
    partial: true,
    error,
  }
}

interface StorageAttemptRoot {
  readonly path: string
  readonly part: StoragePartId
  readonly segments: readonly string[]
}
type Coverage = { error?: StorageError }
type ReadRoot = (
  root: StorageAttemptRoot,
  coverage: Coverage,
  started: { started: boolean },
) => Promise<number>

/** Retain failed root starts until an existing alias recovers them or their coverage is reported. */
export class StorageRootCoverage {
  private readonly missed: (StorageAttemptRoot & { vanished?: true })[] = []
  constructor(private readonly parts: StoragePart[]) {}

  absent(root: StorageAttemptRoot, vanished = false): void {
    this.missed.push({ ...root, ...(vanished ? { vanished: true as const } : {}) })
  }

  async recover(
    path: string,
    part: StoragePartId,
    state: Coverage,
    read: ReadRoot,
  ): Promise<number> {
    let bytes = 0
    for (let index = this.missed.length - 1; index >= 0; index--) {
      const prior = this.missed[index]!
      if (!isInside(prior.path, path) || !isInside(path, prior.path)) continue
      this.missed.splice(index, 1)
      const coverage: Coverage = {}
      let recovered = 0
      const root = { started: false }
      try {
        recovered = await read(prior, coverage, root)
        if (!root.started) coverage.error ??= 'unavailable'
      } catch (error) {
        if (storageReason(error) === 'cancelled') throw error
        coverage.error = storageReason(error)
      }
      if (prior.part === part) {
        bytes += recovered
        state.error ??= coverage.error
      } else {
        const at = this.parts.findIndex((entry) => entry.id === prior.part)
        const previous = this.parts[at]!
        this.parts[at] = {
          ...previous,
          bytes: (previous.bytes ?? 0) + recovered,
          partial: previous.partial || coverage.error !== undefined,
          ...(coverage.error ? { error: coverage.error } : {}),
        }
      }
    }
    return bytes
  }

  finish(): void {
    for (let at = 0; at < this.parts.length; at++) {
      const part = this.parts[at]!
      if (this.missed.some((root) => root.part === part.id && root.vanished))
        this.parts[at] = {
          ...part,
          bytes: part.bytes || null,
          partial: true,
          error: part.error ?? 'unavailable',
        }
    }
  }
}
