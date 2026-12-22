import type { ListingAnswer } from '../../src/shared/listing-published'
import type { ResumableSessionInfo, UnresumableSessionInfo } from '../../src/shared/runtime-ipc'

let seq = 0

/** The stamp every test window's listing carries, and the epoch it reads before asking for it. */
export const TEST_WINDOW_EPOCH = { run: 'test-window', n: 0 }

/**
 * `listConversations` for a test window or client: the two lists it gives, read together and
 * published as main publishes them, each answer newer than the last.
 */
export function listingOf(
  resumable: () => Promise<readonly ResumableSessionInfo[]>,
  unresumable: () => Promise<readonly UnresumableSessionInfo[]> = async () => [],
): () => Promise<ListingAnswer> {
  return async () => {
    const [open, closed] = await Promise.all([resumable(), unresumable()])
    return {
      resumable: [...open],
      unresumable: [...closed],
      published: {
        epoch: TEST_WINDOW_EPOCH,
        seq: ++seq,
        covers: { population: 'listing', complete: true },
      },
    }
  }
}

/**
 * The two reads a window makes of its agents' states when it draws a conversation, answered as a
 * bridge with nothing listed answers them: the epoch, then an empty listing stamped under it.
 */
export function emptyStateReads() {
  return {
    currentEpoch: async () => TEST_WINDOW_EPOCH,
    listConversations: listingOf(async () => []),
  }
}
