import type { StorageError } from '../../shared/storage'

export class StorageFailure extends Error {
  constructor(readonly reason: StorageError) {
    super(reason)
  }
}
export const storageReason = (error: unknown): StorageError =>
  error instanceof StorageFailure ? error.reason : 'unavailable'
export const isMissingStoragePath = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException).code === 'ENOENT'
