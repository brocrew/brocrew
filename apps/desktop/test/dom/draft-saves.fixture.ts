import type { SavedDraft, SavedDrafts } from '../../src/shared/saved-drafts'

/**
 * What main's book holds after these saves, as it merges them: each save sets the slots it names and
 * removes the ones it clears. A window hands over only the drafts it changed.
 */
export function draftsKeptBy(saves: readonly SavedDrafts[]): SavedDraft[] {
  const book = new Map<string, SavedDraft>()
  for (const save of saves) {
    for (const slot of save.cleared ?? []) book.delete(slot)
    for (const draft of save.drafts) book.set(draft.slot, draft)
  }
  return [...book.values()]
}
