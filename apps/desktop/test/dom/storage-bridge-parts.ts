import type { StorageBridge } from '../../src/shared/storage'

/** Storage operations that find nothing, for a test that does not exercise them. */
export const emptyStorageOperations = {
  children: async (location) => ({
    location,
    entries: [],
    smallerCount: 0,
    smallerBytes: 0,
    totalBytes: 0,
    partial: false,
  }),
  reveal: async () => ({ ok: true }),
  pruneBackups: async () => ({ ok: true, removed: 0 }),
  ownFolders: async () => ({ ok: true, folders: [] }),
  checkOwnFolders: async () => ({ ok: true, unsaved: {} }),
  trashOwnFolders: async () => ({ ok: true, stayed: {} }),
} satisfies Partial<StorageBridge>
