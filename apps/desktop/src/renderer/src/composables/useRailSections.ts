import { computed, ref, useId, watch, type ComputedRef, type Ref } from 'vue'
import { railSectionHeading, RAIL_SECTION_REMEMBERED } from '../lib/rail-sections'
import { groupWorkers, workerName } from '../lib/conversation-list'
import { RECENT_CONVERSATION_PAGE_SIZE } from '../../../shared/listing-published'
import { libraryConversationTitle } from '../lib/conversation-row'
import type { AgentIdentities, LibraryEntry } from '../../../shared/runtime-ipc'
import type { AppInfo } from '@brobot2/shared'
import { usePersistentToggle } from './usePersistentToggle'
import type { RailRow, RailSectionRow } from '../lib/conversation-row-view'

const sectionNames = {
  starred: 'Starred',
  brobot: 'BroBot',
  'needs-you': 'Needs you',
  recent: 'Recent',
} as const
export type RailSectionKey = keyof typeof sectionNames
export type { RailSectionRow } from '../lib/conversation-row-view'

/**
 * The starred conversations, newest first by the same recency as Recent: a listed one by its row,
 * one shown only from its starred library entry by that entry's time.
 */
export function starredRailRows(
  entries: ReadonlyMap<string, LibraryEntry>,
  rows: readonly RailRow[],
): RailSectionRow[] {
  if (entries.size === 0) return []
  const listedRows = new Map(rows.map((row) => [row.sessionId, row]))
  return Array.from(entries, ([sessionId, entry]) => {
    const row = listedRows.get(sessionId)
    // A row this window holds and the listing has not named yet sorts first, as it does in Recent.
    if (row) return { at: row.activityAt ?? Number.POSITIVE_INFINITY, row }
    return {
      at: entry.updatedAt,
      row: {
        sessionId,
        label: libraryConversationTitle(entry),
        provider: entry.provider,
        facets: null,
        brobot: false,
        named: null,
        place: null,
        word: '',
        opening: null,
        initialIdentity: entry.recordId === null ? null : undefined,
        elsewhere: false,
      },
    }
  })
    .sort((one, other) => other.at - one.at)
    .map(({ row }): RailSectionRow => row)
}

/** What the rail's sections read. */
export interface RailSectionsProps {
  readonly agents: AgentIdentities | null
  readonly workspaceFolder: AppInfo['workspace'] | null
}

/**
 * Which rows each rail section holds, whether it is open, its count and how much of Recent is shown.
 */
export function useRailSections(
  props: RailSectionsProps,
  rows: ComputedRef<readonly RailRow[]>,
  onScreenId: ComputedRef<string | null>,
  coverageComplete: Readonly<Ref<boolean>>,
  initialRecent: Readonly<Ref<readonly unknown[]>>,
  starredRows: Readonly<Ref<readonly RailSectionRow[]>>,
) {
  const sectionOpen = {
    starred: ref(true),
    brobot: usePersistentToggle(RAIL_SECTION_REMEMBERED.brobot, true),
    'needs-you': usePersistentToggle('brobot2.railNeedsYouOpen', true),
    recent: usePersistentToggle('brobot2.railRecentOpen', true),
  }
  const recentLimit = ref(RECENT_CONVERSATION_PAGE_SIZE)
  watch(
    () => props.workspaceFolder?.path,
    () => (recentLimit.value = RECENT_CONVERSATION_PAGE_SIZE),
  )
  const sectionIdBase = useId()
  const rowsIdOf = (key: RailSectionKey): string => `${sectionIdBase}-rows-${key}`

  const brobotRows = computed(() => rows.value.filter((row) => row.section === 'brobot'))
  const otherRows = computed(() => rows.value.filter((row) => row.section !== 'brobot'))
  const waitingRows = computed(() => otherRows.value.filter((row) => row.standing === 'waiting'))
  const recentRows = computed(() => otherRows.value.filter((row) => row.standing !== 'waiting'))

  function railSection(
    key: RailSectionKey,
    eligible: readonly RailSectionRow[],
    shown: readonly RailSectionRow[],
  ) {
    // "Other conversations" heads the first section below Starred and BroBot.
    const otherHeading = key === (waitingRows.value.length ? 'needs-you' : 'recent')
    const groups = groupWorkers(shown, (row) => row.sessionId)
    const workerHeads = new Map(
      groups.flatMap(({ worker, rows }) =>
        worker
          ? [
              [
                rows[0]!.sessionId,
                {
                  identity: worker.identity,
                  giver: worker.giver,
                  label: workerName(worker, props.agents?.identities ?? null),
                },
              ] as const,
            ]
          : [],
      ),
    )
    const open = sectionOpen[key].value
    const selected = eligible.some((row) => row.sessionId === onScreenId.value)
    // Recent and BroBot are counted from the listing, and an incomplete listing cannot say how many
    // there are: they show only what they hold. Starred reads its own record, and Needs you is
    // the badge of what waits on the person, whichever rows are listed.
    const total =
      (key === 'recent' || key === 'brobot') && !coverageComplete.value ? null : eligible.length
    return {
      key,
      rowIdPrefix: key === 'starred' ? 'rail-starred' : 'rail',
      heading:
        key === 'brobot'
          ? railSectionHeading('brobot', props.agents?.identities ?? null)
          : sectionNames[key],
      rows: groups.flatMap((group) => group.rows),
      otherHeading,
      workerHeads,
      open,
      holdsTheOneOnScreen:
        selected && (!open || !shown.some((row) => row.sessionId === onScreenId.value)),
      count:
        key === 'brobot' && initialRecent.value.length > 0
          ? null
          : total === null
            ? open
              ? `${shown.length} shown`
              : null
            : key !== 'recent'
              ? String(total)
              : open
                ? `${shown.length} of ${total}`
                : String(total),
    }
  }

  const sections = computed(() => {
    const waiting = waitingRows.value
    const recent = recentRows.value
    const starred = starredRows.value
    return [
      ...(starred.length ? [railSection('starred', starred, starred)] : []),
      ...(brobotRows.value.length || starred.length
        ? [railSection('brobot', brobotRows.value, brobotRows.value)]
        : []),
      ...(waiting.length ? [railSection('needs-you', waiting, waiting)] : []),
      ...(recent.length ? [railSection('recent', recent, recent.slice(0, recentLimit.value))] : []),
    ]
  })

  const moreRecent = computed(() =>
    Math.min(RECENT_CONVERSATION_PAGE_SIZE, recentRows.value.length - recentLimit.value),
  )

  return {
    sectionOpen,
    recentLimit,
    rowsIdOf,
    sections,
    moreRecent,
  }
}
