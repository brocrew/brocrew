import type {
  LibraryCounts,
  LibraryFilters,
  LibraryKind,
  LibraryOrigin,
  LibraryProviderCount,
} from '../../../shared/runtime-ipc'
import { A_PROVIDER_FOLDER } from '../../../shared/runtime-ipc'

/**
 * Shared by the facet row, the window note and the empty state, so all three describe one
 * filter the same way. No provider is named here; Provider options come from
 * LibraryCounts.providers.
 */

export type StateKey = 'notImported' | 'unresumable' | 'behind' | 'offDisk' | 'unreadable'

/**
 * Five separate toggles: readable, onDisk and derived are independent facts. why is shown
 * beside each because labels like Unreadable and Behind sound alike.
 */
export const STATE_TOGGLES: readonly { key: StateKey; label: string; why: string }[] = [
  { key: 'notImported', label: 'Not imported', why: `still only in ${A_PROVIDER_FOLDER}` },
  { key: 'unresumable', label: 'Unresumable', why: 'cannot be carried on' },
  { key: 'behind', label: 'Behind / not whole', why: 'what we hold is not all of it' },
  { key: 'offDisk', label: 'Missing on disk', why: 'the provider deleted its file' },
  { key: 'unreadable', label: 'Unreadable', why: 'opens to an empty pane' },
]

/** Where a conversation came from, not which provider. */
export const ORIGIN_OPTIONS: readonly { value: LibraryOrigin | ''; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'ours', label: 'Ran here' },
  { value: 'user-home', label: 'Found in home' },
  // library-filters.test.ts fails when a LIBRARY_ORIGINS member has no option here.
  { value: 'restored', label: 'Restored from a bundle' },
]

export const KIND_OPTIONS: readonly { value: LibraryKind | ''; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'top', label: 'Top-level' },
  { value: 'sub', label: 'Sub-agents' },
]

/** The label capitalises the provider's own word, not a per-provider lookup. */
export function providerOptions(
  counts: Pick<LibraryCounts, 'providers'> | null,
): { value: string; label: string; total: number | null }[] {
  return [
    { value: '', label: 'All', total: null },
    ...(counts?.providers ?? []).map((entry: LibraryProviderCount) => ({
      value: entry.provider,
      label: entry.provider.charAt(0).toUpperCase() + entry.provider.slice(1),
      total: entry.total,
    })),
  ]
}

/** Nothing narrowed. A shared value so "unfiltered" is one thing rather than several empty objects. */
export const NO_FILTERS: LibraryFilters = Object.freeze({})

/** Filters only; the search query is a separate axis. */
export function filterCount(filters: LibraryFilters): number {
  let count = 0
  if (filters.provider !== undefined) count++
  if (filters.profileId !== undefined) count++
  if (filters.origin !== undefined) count++
  if (filters.kind !== undefined) count++
  if (filters.archived !== undefined) count++
  for (const toggle of STATE_TOGGLES) if (filters[toggle.key] === true) count++
  return count
}

/** How many of the five state toggles are on — what the `State` disclosure's badge says. */
export function stateCount(filters: LibraryFilters): number {
  return STATE_TOGGLES.filter((toggle) => filters[toggle.key] === true).length
}

export function anyFilter(filters: LibraryFilters): boolean {
  return filterCount(filters) > 0
}

const FILTER_KEYS = [
  'provider',
  'profileId',
  'origin',
  'kind',
  'archived',
  ...STATE_TOGGLES.map((toggle) => toggle.key),
] as const

/**
 * Tells whether the page in hand answers the current filters: controls change at once, the
 * page a round trip later, so a count from the live controls would be wrong meanwhile.
 * Absent and false compare equal.
 */
export function sameFilters(a: LibraryFilters, b: LibraryFilters): boolean {
  // Not ??, which would treat false as different from absent.
  const set = (value: unknown): unknown => (value === false ? undefined : value)
  return FILTER_KEYS.every((key) => set(a[key]) === set(b[key]))
}

/** label is the window note's form; chip is the empty state's. */
export interface Constraint {
  /** Unique, and used as a `data-cy` suffix and a Vue key. */
  key: StateKey | 'provider' | 'profileId' | 'origin' | 'kind' | 'archived' | 'query'
  label: string
  chip: string
  /** Which clear removes it: the search box or the filters. */
  axis: 'filters' | 'query'
}

/** Includes the query, so the filtered-empty state names every constraint, search included. */
export function activeConstraints(
  filters: LibraryFilters,
  query: string,
  profileName: (slug: string) => string = (slug) => slug,
): Constraint[] {
  const out: Constraint[] = []
  const facet = (
    key: 'provider' | 'profileId' | 'origin' | 'kind',
    axisLabel: string,
    label: string | undefined,
  ): void => {
    if (label === undefined) return
    out.push({ key, label, chip: `${axisLabel}: ${label}`, axis: 'filters' })
  }
  facet(
    'provider',
    'Provider',
    filters.provider === undefined
      ? undefined
      : filters.provider.charAt(0).toUpperCase() + filters.provider.slice(1),
  )
  if (filters.profileId !== undefined) facet('profileId', 'Profile', profileName(filters.profileId))
  facet('origin', 'Origin', ORIGIN_OPTIONS.find((o) => o.value === filters.origin)?.label)
  facet('kind', 'Kind', KIND_OPTIONS.find((o) => o.value === filters.kind)?.label)
  if (filters.archived !== undefined) {
    const label = filters.archived === 'only' ? 'Archived' : 'Not archived'
    out.push({ key: 'archived', label, chip: label, axis: 'filters' })
  }
  for (const toggle of STATE_TOGGLES) {
    if (filters[toggle.key] === true)
      out.push({ key: toggle.key, label: toggle.label, chip: toggle.label, axis: 'filters' })
  }
  const needle = query.trim()
  if (needle !== '')
    out.push({ key: 'query', label: `“${needle}”`, chip: `“${needle}”`, axis: 'query' })
  return out
}

/** The query is left alone: it lives in the search box, so the caller clears that for 'query'. */
export function withoutConstraint(filters: LibraryFilters, key: Constraint['key']): LibraryFilters {
  const next: LibraryFilters = { ...filters }
  if (key !== 'query') delete next[key]
  return next
}
