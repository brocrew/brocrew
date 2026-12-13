import {
  NO_NOTES,
  readingOf,
  replayPages,
} from '../../src/main/database/sqlite/agents/own-note-rows'
import type { OwnNotesReading, OwnNotesVersion } from '../../src/shared/own-notes'

/** What the store reads back from whole pages, newest first, with ids in the order notes appear. */
export function pagesReading(profile: string, pages: readonly OwnNotesVersion[]): OwnNotesReading {
  let made = 0
  const kept = replayPages(NO_NOTES, '', [...pages].reverse(), () => `note-${String(++made)}`)
  return { profile, ...readingOf(kept) }
}
