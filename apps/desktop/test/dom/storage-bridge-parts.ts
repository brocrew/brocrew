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
} satisfies Pick<StorageBridge, 'children' | 'reveal' | 'pruneBackups'>
