import type { TurnEnding } from '@brobot2/shared'
import type { LibraryPage } from '../../../shared/runtime-ipc'

/** `page` with each ended conversation's row saying that ending; every other row is kept as is. */
export function withTheirEndings(
  page: LibraryPage,
  ended: ReadonlyMap<string, TurnEnding>,
): LibraryPage {
  if (!page.entries.some((entry) => saysOtherwise(entry, ended))) return page
  return {
    ...page,
    entries: page.entries.map((entry) =>
      saysOtherwise(entry, ended) ? { ...entry, lastEnding: ended.get(entry.recordId!)! } : entry,
    ),
  }
}

function saysOtherwise(
  entry: LibraryPage['entries'][number],
  ended: ReadonlyMap<string, TurnEnding>,
): boolean {
  const ending = entry.recordId === null ? undefined : ended.get(entry.recordId)
  return ending !== undefined && ending !== entry.lastEnding
}
