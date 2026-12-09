import type { ListingAnswer } from '../../src/shared/listing-published'
import type { ResumableSessionInfo, UnresumableSessionInfo } from '../../src/shared/runtime-ipc'

let seq = 0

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
        epoch: { run: 'test-window', n: 0 },
        seq: ++seq,
        covers: { population: 'listing', complete: true },
      },
    }
  }
}
