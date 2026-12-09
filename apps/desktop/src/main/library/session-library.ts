import type { Provider } from '@brobot2/shared'
import type { ChildDescent, ProviderDescription } from '../adopt/discover-sessions'
import type { UserHomeDiscovery } from '../adopt/user-homes'
import type { RecordedSession } from '../db/session-store'
import type {
  LibraryChild,
  LibraryCounts,
  LibraryEntry,
  LibraryFilters,
  LibraryPage,
  LibraryQuery,
} from '../../shared/runtime-ipc'
import { DEFAULT_PROFILE_ID, foldProfileName, isNotImported } from '../../shared/runtime-ipc'
import { libraryProviderId } from '../../shared/runtime-ipc-parts/library-vocabulary'
import { fieldsMatch, searchPhrase } from '../../shared/work-search'

export type { LibraryEntry, LibraryFilters, LibraryPage, LibraryQuery }

/**
 * Merges our recorded sessions with the user's own Claude and Codex homes into one
 * list, keyed on the provider's session id so a held conversation and its home file
 * are one row. The homes only supply conversations we never ran, since ours run in
 * per-profile homes the scan cannot see.
 */

export interface LibraryDeps {
  /** Every session we have recorded, reopenable or not. */
  recorded(): RecordedSession[]
  /** What is in the user's own provider homes right now. */
  userHomeSessions(): UserHomeDiscovery
  /** What Claude's own index says about the sessions in its home, keyed by session id. */
  indexedDescriptions(): Promise<Map<string, ProviderDescription>>
  /** When a person archived one of our conversations, epoch ms, or null when it is not archived. */
  archivedAt(recordId: string): number | null
  /** The app's title reader, when the source has conversation identities. */
  recordedTitle?(recordId: string): string | null
}

/** A page is bounded so a corpus of two thousand conversations cannot arrive as one IPC message. */
export const DEFAULT_LIBRARY_LIMIT = 200

/**
 * Merges the sources, filters, counts and returns one page, newest first.
 */
export async function readLibrary(
  deps: LibraryDeps,
  query: LibraryQuery = {},
): Promise<LibraryPage> {
  const { entries, skipped } = await resolveLibrary(deps)
  const counts = tally(entries)
  const candidates = entries.filter(
    (entry) =>
      (query.recordId === undefined || entry.recordId === query.recordId) &&
      passesFilters(entry, query.filters),
  )
  const searching = Boolean(query.query?.trim())
  const matched = searching
    ? candidates.filter((entry) => {
        const title = displayTitle(entry, deps)
        if (!matches(entry, query.query, title)) return false
        entry.title = title
        return true
      })
    : candidates
  const offset = Math.max(0, query.offset ?? 0)
  const limit = Math.max(0, query.limit ?? DEFAULT_LIBRARY_LIMIT)
  if (query.revealEntryId !== undefined) {
    const index = matched.findIndex((entry) => entry.id === query.revealEntryId)
    if (index > 0) matched.unshift(...matched.splice(index, 1))
  }
  const page = matched.slice(offset, offset + limit)
  if (!searching) fillRecordedTitles(page, deps)
  return {
    entries: page,
    matched: matched.length,
    counts,
    skipped: skipped.slice(0, MAX_SKIPPED_REPORTED),
    skippedTotal: skipped.length,
  }
}

export async function readStarredLibrary(
  deps: LibraryDeps,
  starred: ReadonlySet<string>,
): Promise<readonly LibraryEntry[]> {
  if (starred.size === 0) return []
  const { entries } = await resolveLibrary(deps, starred)
  fillRecordedTitles(entries, deps)
  return entries
}

function fillRecordedTitles(entries: LibraryEntry[], deps: LibraryDeps): void {
  for (const entry of entries) entry.title = displayTitle(entry, deps)
}

function displayTitle(entry: LibraryEntry, deps: LibraryDeps): string {
  return entry.recordId === null
    ? entry.title
    : (deps.recordedTitle?.(entry.recordId) ?? entry.title)
}

async function resolveLibrary(deps: LibraryDeps, starred?: ReadonlySet<string>) {
  const recorded = deps.recorded()
  // In a Starred read, ids a recorded row answers are struck off, so a home is read
  // only for starred conversations we do not hold.
  const unresolved = starred === undefined ? undefined : new Set(starred)

  // A row with no provider id cannot match a home file, so it is left out of this map
  // and listed by the second loop.
  const byProviderId = new Map<string, RecordedSession>()
  for (const row of recorded) {
    if (unresolved !== undefined) {
      unresolved.delete(stableId(row))
      unresolved.delete(row.sessionId)
    } else if (row.providerSessionId !== null) {
      // `recorded()` is newest first, and the first row of a provider id is the one kept: the same
      // row the recorded-only loop below keeps, and the one a Starred read keeps.
      const key = libraryProviderId(row.provider, row.providerSessionId)
      if (!byProviderId.has(key)) byProviderId.set(key, row)
    }
  }

  const discovery = unresolved?.size === 0 ? { found: [], skipped: [] } : deps.userHomeSessions()
  const indexed =
    unresolved === undefined || discovery.found.length > 0
      ? await deps.indexedDescriptions()
      : new Map<string, ProviderDescription>()
  const entries: LibraryEntry[] = []
  const claimed = new Set<string>()
  /**
   * `id` is the renderer's row key and the handle import outcomes attach to, so both
   * loops drop duplicates (a home listed twice, or two rows sharing a provider id).
   */
  const emitted = new Set<string>()

  // Every conversation still in a user home, whether or not we hold it.
  for (const found of discovery.found) {
    const id = libraryProviderId(found.provider, found.sessionId)
    if (emitted.has(id) || (unresolved !== undefined && !unresolved.has(id))) continue
    emitted.add(id)
    const row = byProviderId.get(id) ?? null
    if (row) claimed.add(id)
    const described = found.description ?? indexed.get(found.sessionId)
    entries.push({
      // The provider's id, not our row id, so the entry keeps its id when the conversation
      // is imported.
      id,
      provider: found.provider,
      providerSessionId: found.sessionId,
      recordId: row?.sessionId ?? null,
      cwd: found.cwd,
      title: caption(described?.title),
      preview: caption(described?.preview),
      createdAt: found.createdAt,
      updatedAt: found.updatedAt,
      bytes: found.bytes,
      ...(row === null ? { origin: 'user-home' as const } : provenanceOf(row)),
      onDisk: true,
      readable: row?.hasTranscript ?? false,
      derived: row?.derived ?? null,
      // Null, not a default, when we hold no row: we have no turns of it to report an
      // ending for.
      lastEnding: row?.lastEnding ?? null,
      /**
       * `row === null`, not `??`: a held row's null reason means it can be reopened and
       * must not become NOT_IMPORTED.
       */
      unresumableReason: row === null ? NOT_IMPORTED : row.unresumableReason,
      // The home's live descent wins while it has one; the row's stored copy covers a file
      // that is gone.
      child: libraryChild(found.child) ?? libraryChild(row?.child ?? undefined),
    })
  }

  // Everything we have recorded that no home offered. Two very different kinds live here, told
  // apart by the row itself: sessions this app ran, and sessions the sweep rescued whose provider
  // file has since been deleted underneath it.
  for (const row of recorded) {
    if (
      row.providerSessionId !== null &&
      claimed.has(libraryProviderId(row.provider, row.providerSessionId))
    ) {
      continue
    }
    const id = stableId(row)
    // `claimed` only covers rows a home offered. Two rows recorded against the SAME provider id
    // whose file has since been deleted are in neither set, and would both arrive here.
    if (emitted.has(id)) continue
    emitted.add(id)
    if (starred === undefined || isRecordedStarred(starred, row)) {
      entries.push(recordedEntry(row))
    }
  }

  // Marked before the filters, so asking for the archived ones reaches past the page.
  for (const entry of entries) {
    const archivedAt = entry.recordId === null ? null : deps.archivedAt(entry.recordId)
    if (archivedAt !== null) entry.archivedAt = archivedAt
  }

  entries.sort((a, b) => b.updatedAt - a.updatedAt)

  return { entries, skipped: discovery.skipped }
}

/**
 * Origin as the store recorded it, unchanged by a home also offering the file;
 * profileId is set only for `ours`.
 */
function provenanceOf(row: RecordedSession): Pick<LibraryEntry, 'origin' | 'profileId'> {
  const origin = row.restoredFromBundle ? 'restored' : row.foundInUserHome ? 'user-home' : 'ours'
  return {
    origin,
    // Only `ours` ran here as an identity; a row from before profiles ran as the
    // default, as resume resolves it. Absent, not null, for the other origins.
    ...(origin === 'ours' ? { profileId: row.profileId ?? DEFAULT_PROFILE_ID } : {}),
  }
}

export function recordedEntry(row: RecordedSession): LibraryEntry {
  return {
    id: stableId(row),
    provider: row.provider,
    providerSessionId: row.providerSessionId,
    recordId: row.sessionId,
    cwd: row.cwd,
    title: '',
    preview: '',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    bytes: null,
    ...provenanceOf(row),
    onDisk: false,
    readable: row.hasTranscript,
    derived: row.derived,
    lastEnding: row.lastEnding,
    unresumableReason: row.unresumableReason,
    // With no home left to ask, the stored descent is the only record that this
    // conversation was a child.
    child: libraryChild(row.child ?? undefined),
  }
}

/** How many unreadable files are described individually. The total is always reported. */
const MAX_SKIPPED_REPORTED = 50

/**
 * Captions are whatever the user typed and can be whole documents, so they are
 * capped here; search runs main-side over the same capped text, so it only matches
 * what the row shows.
 */
const MAX_CAPTION_CHARS = 300

function caption(value: string | undefined): string {
  const text = value ?? ''
  return text.length <= MAX_CAPTION_CHARS ? text : `${text.slice(0, MAX_CAPTION_CHARS)}…`
}

/**
 * The unresumable reason for a home conversation we hold no row for; worded as the
 * next step.
 */
const NOT_IMPORTED = 'it has not been imported yet — import it to read it here'

/**
 * Maps a descent to the wire shape with every missing field as null so renderers
 * check one shape; null for the whole means not a child. The reopen list in
 * runtime-host.ts uses it too.
 */
export function libraryChild(child: ChildDescent | undefined): LibraryChild | null {
  if (!child) return null
  return {
    parentSessionId: child.parentSessionId ?? null,
    depth: child.depth ?? null,
    nickname: child.nickname ?? null,
    role: child.role ?? null,
  }
}

export function isRecordedStarred(starred: ReadonlySet<string>, row: RecordedSession): boolean {
  return starred.has(stableId(row)) || starred.has(row.sessionId)
}

/**
 * Uses the provider's id so the key does not change when a conversation is imported
 * (the UI attaches import outcomes to it); a row with no provider id uses our row id.
 */
function stableId(row: RecordedSession): string {
  return row.providerSessionId === null
    ? row.sessionId
    : libraryProviderId(row.provider, row.providerSessionId)
}

function matches(entry: LibraryEntry, query: string | undefined, displayTitle: string): boolean {
  const typed = (query ?? '').trim()
  if (typed === '') return true
  // Read as work search reads text, so punctuation is a gap between words; still one phrase.
  return fieldsMatch(
    [searchPhrase(typed)],
    [displayTitle, entry.title, entry.preview, entry.cwd, entry.provider],
  )
}

/**
 * Anything other than `current` or never projected (null) is behind; written as the
 * complement so a new DerivedState counts as behind.
 */
function isBehind(derived: LibraryEntry['derived']): boolean {
  return derived !== null && derived !== 'current'
}

/**
 * Exported so tests can check each clause alone. Every clause only narrows, so an
 * empty filters object equals undefined.
 */
export function passesFilters(entry: LibraryEntry, filters: LibraryFilters | undefined): boolean {
  if (filters === undefined) return true
  if (filters.provider !== undefined && entry.provider !== filters.provider) return false
  if (
    filters.profileId !== undefined &&
    (entry.profileId === undefined ||
      foldProfileName(entry.profileId) !== foldProfileName(filters.profileId))
  )
    return false
  if (filters.origin !== undefined && entry.origin !== filters.origin) return false
  if (filters.kind === 'sub' && entry.child === null) return false
  if (filters.kind === 'top' && entry.child !== null) return false
  if (filters.notImported === true && !isNotImported(entry)) return false
  if (filters.unresumable === true && entry.unresumableReason === null) return false
  if (filters.behind === true && !isBehind(entry.derived)) return false
  if (filters.offDisk === true && entry.onDisk) return false
  if (filters.unreadable === true && entry.readable) return false
  if (filters.archived === 'only' && entry.archivedAt === undefined) return false
  if (filters.archived === 'left-out' && entry.archivedAt !== undefined) return false
  return true
}

function tally(entries: LibraryEntry[]): LibraryCounts {
  const counts: LibraryCounts = {
    total: entries.length,
    ours: 0,
    userHome: 0,
    restored: 0,
    imported: 0,
    notImported: 0,
    onlyHere: 0,
    providers: [],
  }
  // The Provider facet's options come from here because the renderer must not know
  // provider names.
  const byProvider = new Map<Provider, number>()
  for (const entry of entries) {
    byProvider.set(entry.provider, (byProvider.get(entry.provider) ?? 0) + 1)
    // Whatever its origin, a row that offers Import is counted where the filter lists it.
    const notImported = isNotImported(entry)
    if (notImported) counts.notImported += 1
    if (entry.origin === 'ours') {
      counts.ours += 1
      continue
    }
    // A restored bundle is counted on its own: its provider never held it here, so it
    // is neither imported nor rescued history.
    if (entry.origin === 'restored') {
      counts.restored += 1
      continue
    }
    counts.userHome += 1
    if (!notImported) counts.imported += 1
    if (entry.recordId !== null && !entry.onDisk) counts.onlyHere += 1
  }
  // Busiest first, ties by name so the menu order is stable between reads.
  counts.providers = [...byProvider.entries()]
    .map(([provider, total]) => ({ provider, total }))
    .sort((a, b) => b.total - a.total || a.provider.localeCompare(b.provider))
  return counts
}
