import type { StorageBridge } from '../../../shared/storage'
import { readableError } from './session-record'
import { storageError } from './storage-words'

export async function revealStorageFolder(
  storage: () => Pick<StorageBridge, 'reveal'>,
  reportFailure: (words: string) => void,
  ...target: Parameters<StorageBridge['reveal']>
): Promise<void> {
  try {
    const result = await storage().reveal(...target)
    if (!result.ok) reportFailure(storageError(result.error))
  } catch (error) {
    reportFailure(readableError(error))
  }
}
