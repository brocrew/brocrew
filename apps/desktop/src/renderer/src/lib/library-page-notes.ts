import { sameLocalDay } from '../../../shared/local-time'

/** Main counts matches before paging, so a narrow search can still return a complete list. */
export function windowNoteShows(page: { shown: number; matched: number }): boolean {
  return page.shown < page.matched
}

export function windowNoteCta(state: { searching: boolean; filtered: boolean }): string {
  if (state.filtered && state.searching) return 'Narrow the filters or search'
  if (state.filtered) return 'Narrow the filters'
  return state.searching ? 'Narrow the search' : 'Search'
}

/** When a filtered page is complete, the pinned count still declares the narrowing. */
export function narrowingDeclaredBy(state: {
  shown: number
  matched: number
  filtered: boolean
}): 'window-note' | 'pinned-count' | 'nothing-to-declare' {
  if (windowNoteShows(state)) return 'window-note'
  return state.filtered ? 'pinned-count' : 'nothing-to-declare'
}

/** The count includes unreadable sources, even whole folders. Recorded copies can still match. */
export function searchScopeNote(
  page: { skippedTotal: number } | null,
  gesture: { searching: boolean },
): string | null {
  if (page === null || page.skippedTotal <= 0) return null
  // Filtered search still searched, even when the filtered view takes precedence.
  const one = page.skippedTotal === 1
  const what = gesture.searching ? 'search' : 'filter'
  return `Couldn’t read ${page.skippedTotal} ${one ? 'entry' : 'entries'} to ${what} ${one ? 'it' : 'them'}.`
}

export type Recency = 'today' | 'week' | 'older'

/** Use the local calendar day for Today. */
export function recencyOf(at: number, now: number): Recency {
  if (sameLocalDay(at, now)) return 'today'
  return now - at < 7 * 24 * 60 * 60 * 1000 ? 'week' : 'older'
}

/** A reactive caller can pass its clock so freshness labels advance without a new read. */
export function ago(at: number, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - at) / 60000))
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`
}
