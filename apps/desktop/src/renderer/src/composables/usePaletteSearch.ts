import { computed, onUnmounted, ref, watch, type Ref } from 'vue'
import { agentName, type AgentIdentity, type Provider } from '../../../shared/runtime-ipc'
import type {
  ConversationSearchHit,
  GroupedWorkSearch,
  GroupedWorkSearchPreview,
  WorkSearchPage,
  WorkSearchQuery,
  WorkSearchResult,
} from '../../../shared/work-search'
import { WORK_SEARCH_WORDS } from '../../../shared/work-search-words'
import { appClosing } from '../lib/app-closing'
import { fullTime, localDayEnd, localDayStart } from '../lib/clock'
import { useProviderLabel } from './useProviderLabel'
import type { PaletteCommand, PaletteOpenRow } from '../lib/command-palette'
import { readableError } from '../lib/session-record'
import { conversationTitle } from '../lib/conversation-list'

interface PaletteSearchProps {
  conversations: readonly PaletteOpenRow[]
  searchCaller?: string | null
  profiles?: readonly AgentIdentity[]
  searchConversations?: (caller: string, query: WorkSearchQuery) => Promise<WorkSearchResult>
}

export type SearchRow = PaletteCommand & {
  readonly expandProfile?: string
  readonly recordedStatus?: string | null
}

export interface SearchBand {
  group: PaletteCommand['group']
  rows: readonly SearchRow[]
  profileGroup?: { key: string; name: string; matched: number | null }
}

export function usePaletteSearch(
  props: PaletteSearchProps,
  query: Ref<string>,
  showing: Ref<boolean>,
  titleOf: (row: PaletteOpenRow) => string = (row) => conversationTitle(row.label, row.named),
) {
  const profile = ref('')
  const grouped = ref(false)
  const dates = ref({ from: '', to: '' })
  const invalidDates = computed(() => {
    const { from, to } = dates.value
    return from !== '' && to !== '' && from > to
  })
  const clearDates = () => {
    dates.value = { from: '', to: '' }
  }
  const searchAvailable = computed(() => !!props.searchCaller && !!props.searchConversations)
  const useReader = computed(
    () =>
      searchAvailable.value &&
      (query.value.trim() !== '' ||
        profile.value !== '' ||
        grouped.value ||
        dates.value.from !== '' ||
        dates.value.to !== ''),
  )
  const searchPage = ref<WorkSearchPage | null>(null)
  const searchHits = ref<readonly ConversationSearchHit[]>([])
  const searchGroups = ref<GroupedWorkSearch['groups']>([])
  const searchGaps = ref({ unread: 0, skipped: 0 })
  const searchBusy = ref(false)
  const searchFailed = ref<string | null>(null)
  let searchRequest = 0

  async function readConversations(more = false): Promise<void> {
    const caller = props.searchCaller
    const search = props.searchConversations
    const cursor = more ? searchPage.value?.next_cursor : null
    if (
      appClosing.value ||
      !caller ||
      !search ||
      invalidDates.value ||
      searchBusy.value ||
      (more && !cursor)
    )
      return
    const { from, to } = dates.value
    const reading = ++searchRequest
    searchBusy.value = true
    searchFailed.value = null
    try {
      const result = await search(caller, {
        words: query.value.trim(),
        ...(profile.value ? { profile: profile.value } : {}),
        ...(grouped.value ? { grouped: true } : {}),
        ...(from ? { from: localDayStart(from) } : {}),
        ...(to ? { to: localDayEnd(to) } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 20,
        includeConversationMetadata: true,
      })
      if (reading !== searchRequest) return
      if (!result.ok) {
        searchFailed.value = 'Could not search conversations.'
        return
      }
      const hits = new Map(searchHits.value.map((hit) => [hit.conversation, hit]))
      for (const hit of result.page.hits) hits.set(hit.conversation, hit)
      searchHits.value = [...hits.values()]
      // The last pass counts only what changed, so the totals already shown stay.
      const changed = result.page.changed_while_paging === true
      const total = changed ? searchPage.value?.grouped?.matched : result.page.grouped?.matched
      if (result.page.grouped) {
        // A scan that stopped on its budget resumes after the last conversation it read, so a
        // later page can bring back a profile with more of its previews.
        const groups = new Map(searchGroups.value.map((group) => [group.profile, group]))
        for (const group of result.page.grouped.groups) {
          const known = groups.get(group.profile)
          const previews = new Map((known?.previews ?? []).map((hit) => [hit.conversation, hit]))
          for (const hit of group.previews) previews.set(hit.conversation, hit)
          const matched = changed ? (known?.matched ?? null) : group.matched
          groups.set(group.profile, { ...group, matched, previews: [...previews.values()] })
        }
        searchGroups.value = [...groups.values()]
      }
      searchPage.value = result.page.grouped
        ? { ...result.page, grouped: { ...result.page.grouped, matched: total ?? null } }
        : result.page
      searchGaps.value = {
        unread: searchGaps.value.unread + result.page.rows_unread,
        skipped: searchGaps.value.skipped + result.page.ledgers_skipped,
      }
    } catch (cause) {
      if (reading === searchRequest) searchFailed.value = readableError(cause)
    } finally {
      if (reading === searchRequest) searchBusy.value = false
    }
  }

  watch(
    [
      query,
      profile,
      grouped,
      () => dates.value.from,
      () => dates.value.to,
      showing,
      () => props.searchCaller,
      searchAvailable,
    ],
    (_selected, _old, cleanUp) => {
      searchRequest += 1
      searchHits.value = []
      searchGroups.value = []
      searchPage.value = null
      searchGaps.value = { unread: 0, skipped: 0 }
      searchBusy.value = false
      searchFailed.value = null
      if (!showing.value) {
        profile.value = ''
        grouped.value = false
        clearDates()
        return
      }
      if (invalidDates.value) {
        searchFailed.value = 'From must be on or before To.'
        return
      }
      if (!useReader.value) return
      const timer = window.setTimeout(() => void readConversations(), 180)
      cleanUp(() => window.clearTimeout(timer))
    },
  )
  onUnmounted(() => {
    searchRequest += 1
  })

  const loadedConversations = computed(
    () => new Map(props.conversations.map((row) => [row.sessionId, row])),
  )
  const profileName = (slug: string): string => agentName(slug, props.profiles ?? null)
  const providerLabel = useProviderLabel()

  function readerCommand(hit: GroupedWorkSearchPreview, profileId: string | null): SearchRow {
    const row = loadedConversations.value.get(hit.conversation)
    // ⚑ **The name the screen's own row says, when it names one**: the hit's title is what the
    // search read, and a conversation renamed while the palette stays open must not keep it.
    const title = row?.named ? titleOf(row) : hit.title
    return {
      id: `open-${hit.conversation}`,
      title,
      recorded: hit.metadata,
      recordedStatus: hit.status,
      detail: [
        profileId ? profileName(profileId) : null,
        hit.metadata?.provider ? providerLabel(hit.metadata.provider as Provider) : null,
        row?.word,
        fullTime(hit.last_active_at),
        `Conversation ${hit.address}`,
        ...hit.matched_task_labels,
        hit.tasks_omitted
          ? `${hit.tasks_omitted} more matching ${hit.tasks_omitted === 1 ? 'task' : 'tasks'}`
          : null,
        row?.place,
        row?.opening,
      ]
        .filter(Boolean)
        .join(' · '),
      group: 'conversations',
      keywords: [],
      action: { kind: 'read-conversation', sessionId: hit.conversation },
      row: {
        id: hit.conversation,
        facets: row?.facets ?? null,
        plateLabel: title,
        head: 'plain',
        title,
        marks: [
          ...(hit.metadata?.archived_at != null
            ? [
                {
                  key: 'archived',
                  text: 'Archived',
                  tone: 'archived',
                  hint: fullTime(hit.metadata.archived_at),
                  cy: 'palette-recorded-archive',
                },
              ]
            : []),
          ...(hit.metadata?.title_author?.kind === 'person'
            ? [{ key: 'named', text: 'Named by you', cy: 'palette-recorded-title-author' }]
            : []),
        ],
        status: {
          profile: profileId ? profileName(profileId) : null,
          provider: (hit.metadata?.provider ?? null) as Provider | null,
          word: row?.word ?? null,
          place: row?.place ?? null,
          tail: [
            fullTime(hit.last_active_at),
            `Conversation ${hit.address}`,
            ...hit.matched_task_labels,
            ...(hit.tasks_omitted
              ? [`${hit.tasks_omitted} more matching ${hit.tasks_omitted === 1 ? 'task' : 'tasks'}`]
              : []),
            ...(row?.opening ? [row.opening] : []),
            ...(hit.status
              ? [{ text: `Status: ${hit.status}`, cy: 'palette-recorded-status', hint: hit.status }]
              : []),
          ],
        },
      },
    }
  }

  const readerBands = computed<readonly SearchBand[]>(() => {
    if (grouped.value) {
      const readers = searchGroups.value.map((group): SearchBand => {
        const key = `profile:${group.profile ?? ''}`
        const name = group.profile ? profileName(group.profile) : 'No profile'
        const rows = group.previews.map((hit) => readerCommand(hit, group.profile))
        const matched = searchPage.value?.grouped?.matched == null ? null : group.matched
        if (group.profile !== null && (matched === null || matched > rows.length)) {
          rows.push({
            id: `expand-${key}`,
            title: matched === null ? `Search ${name}` : `All ${matched} from ${name}`,
            detail: null,
            group: 'conversations',
            keywords: [],
            action: null,
            expandProfile: group.profile,
          })
        }
        return { group: 'conversations', rows, profileGroup: { key, name, matched } }
      })
      return readers
    }
    const rows = searchHits.value.map((hit) =>
      readerCommand(
        { ...hit, matched_task_labels: hit.matched_tasks.map((task) => task.label) },
        hit.profile,
      ),
    )
    return rows.length === 0 ? [] : [{ group: 'conversations', rows }]
  })

  const searchIncomplete = computed(
    () =>
      searchPage.value?.complete === false ||
      searchGaps.value.unread > 0 ||
      searchGaps.value.skipped > 0,
  )

  const searchNote = computed(() => {
    const page = searchPage.value
    if (!page) return searchFailed.value ? '' : 'Searching conversations…'
    const gaps = [
      searchGaps.value.unread
        ? `${searchGaps.value.unread} unread ${searchGaps.value.unread === 1 ? 'row' : 'rows'}`
        : null,
      searchGaps.value.skipped
        ? `${searchGaps.value.skipped} skipped ${searchGaps.value.skipped === 1 ? 'ledger' : 'ledgers'}`
        : null,
    ].filter(Boolean)
    const total = page.grouped?.matched
    const groupCount = searchGroups.value.length
    const count = page.grouped
      ? total == null
        ? `${groupCount} profile ${groupCount === 1 ? 'group' : 'groups'} shown.`
        : `${total} matching ${total === 1 ? 'conversation' : 'conversations'}.`
      : `${searchHits.value.length} shown.`
    return [
      count,
      // Show more read the details of conversations already listed, so it added no row.
      ...(page.title_details_of_shown === true ? [WORK_SEARCH_WORDS.detailsOfShown] : []),
      ...(gaps.length ? [`${gaps.join(' · ')}.`] : []),
      ...(searchIncomplete.value ? ['Results may be incomplete.'] : []),
    ].join(' ')
  })

  return {
    profile,
    grouped,
    dates,
    invalidDates,
    clearDates,
    searchAvailable,
    useReader,
    searchPage,
    searchBusy,
    searchFailed,
    readConversations,
    readerBands,
    searchIncomplete,
    searchNote,
  }
}
