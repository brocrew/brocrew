import { nextTick } from 'vue'
import type { LookStage } from '../capture'
import { settingsWindow } from './settings-window'
import { emptyStorageOperations } from '../../test/dom/storage-bridge-parts'
import type { StorageBridge, StorageOverview } from '../../src/shared/storage'

export async function storageWindow(
  stage: LookStage,
  overview: StorageOverview,
  over: Partial<StorageBridge> = {},
) {
  const screen = settingsWindow('storage')
  window.api = {
    ...window.api,
    storage: {
      ...emptyStorageOperations,
      freeSpace: async () => overview.freeBytes,
      nearlyFull: async () => false,
      measure: async () => overview,
      clearCache: async () => ({ ok: true, operation: { id: 1, status: 'complete' } }),
      watchCacheClear: () => () => {},
      ...over,
    } satisfies StorageBridge,
  }
  const mounted = stage.mount(screen, {})
  for (let turn = 0; turn < 12; turn++) await nextTick()
  await new Promise((done) => setTimeout(done, 100))
  return mounted
}
