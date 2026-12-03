import type { MemoryAmendment, MemoryAmendmentWrite } from '../../src/shared/agent-memory'
import type { SessionStore } from '../../src/main/db/session-store'

/**
 * An amendment recorded and settled in one step, as the row a finished edit leaves: begun, then
 * settled as observed to match what it said. `null` when the store refuses it.
 */
export function amendmentWritten(
  store: SessionStore,
  said: MemoryAmendmentWrite,
  at: number,
): MemoryAmendment | null {
  const begun = store.beginMemoryAmendment(said, at)
  if (begun === null) return null
  if (!store.settleMemoryAmendment(said.profileSlug, begun.id, { text: said.textAfter }, said.by))
    throw new Error('the amendment it began could not be settled')
  return store.memoryAmendment(said.profileSlug, begun.id)
}
