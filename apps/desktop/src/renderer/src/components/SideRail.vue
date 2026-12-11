<script setup lang="ts">
import { vButtonKeys } from '../lib/button-keys'
import { useClientApi } from '../client-provider/injection'
import { useProviderNames } from '../composables/useProviderNames'
import { useProviderLabel } from '../composables/useProviderLabel'
import { providerNamesIn } from '../lib/front-door-words'
import type { WhatEachConversationIsWaitingOn } from '../../../shared/task-contracts'

import { chordKeys, chordSaid, platformHere } from '../lib/this-computer'
import crewMark from '../assets/brocrew-mark.svg'
import { computed, ref } from 'vue'
import { NEEDS_YOU } from '../lib/agent-state'
import {
  conversationTitle,
  workerDescription,
  type ListedConversation,
} from '../lib/conversation-list'
import { RECENT_CONVERSATION_PAGE_SIZE } from '../../../shared/listing-published'
import {
  type ConversationIdentity,
  type ConversationIdentityBatchInput,
} from '../../../shared/conversation-title'
import type { WorkSearchQuery, WorkSearchResult } from '../../../shared/work-search'
import {
  allConversationsHolds,
  type PaletteAgent,
  type PaletteNavigation,
} from '../lib/command-palette'
import type { AgentIdentities, LibraryEntry } from '../../../shared/runtime-ipc'
import { PARTIAL_WAITING_COUNT, providerStopNotice } from '../lib/live-signal'
import { libraryConversationTitle } from '../lib/conversation-row'
import { ROWS_UNREAD_LEAD } from '../lib/rows-unread'

import type { ProviderLimitsView } from '../lib/persons-queue'
import type { ProviderBlockStore } from '../lib/provider-limit-facts'
import { useMinuteClock } from '../composables/useMinuteClock'
import { useScheduledWork } from '../composables/useScheduledWork'
import { upcomingCount } from '../lib/scheduled-list'
import type { RailSays } from '../composables/useWhoCalledWhom'
import type { AppInfo } from '@brobot2/shared'
import type { SessionRecord } from '../lib/session-record'
import ConversationRow from './ConversationRow.vue'
import ConversationStarButton from './ConversationStarButton.vue'
import CommandPalette from './CommandPalette.vue'
import UpdatesMenu from './UpdatesMenu.vue'
import WorkspacesSection from './WorkspacesSection.vue'
import VersionButton from './VersionButton.vue'
import { COLLAPSE_THE_MENU, EXPAND_THE_MENU } from '../lib/rail-fold'
import { useRailFooter } from '../composables/useRailFooter'
import { useRailRows, type RailRow } from '../composables/useRailRows'
import { useRailRowViews } from '../composables/useRailRowViews'
import { keptIfSame } from '../lib/kept-if-same'
import { useConversationStars } from '../composables/useConversationStars'
import {
  useRailSections,
  type RailSectionKey,
  type RailSectionRow,
} from '../composables/useRailSections'

const client = useClientApi()
const nameOfProvider = useProviderNames(client)
const conversationsHeld = computed(() => allConversationsHolds(nameOfProvider))
const providerLabel = useProviderLabel()
const props = withDefaults(
  defineProps<{
    /** The conversations this window is fed — `SessionStore.live`. */
    open: readonly Readonly<SessionRecord>[]
    providerBlocks?: ProviderBlockStore
    activeId: string | null
    /** The record on screen, which `open` may not hold; paletteAgent reads it. */
    onScreen?: SessionRecord | null
    /** Which non-conversation destination is showing: a place, or null. */
    place: string | null
    /** The main process's waiting count, which the Dock also shows; passed in, not derived here. */
    needsYou?: number
    needsYouPartial?: boolean
    queueLooked?: boolean
    /** Names each row's agent and worker; `null` until read. */
    agents?: AgentIdentities | null
    /** `AppInfo.workspace`, drawn in the footer; `null` until the app info arrives. */
    workspaceFolder?: AppInfo['workspace'] | null
    /** `AppInfo.version`, for the menu before updates answer. */
    appVersion?: string | null
    /** The same provider limits view the Waiting on you page draws. */
    limits?: ProviderLimitsView | null
    /**
     * Handed in from the screen: a child's work moves are written to the child's ledger,
     * so this window's records cannot derive the wait. `null` means not read yet.
     */
    waiting?: WhatEachConversationIsWaitingOn | null
    /** Collapsed to its icons, and each conversation to its avatar and work label. */
    collapsed?: boolean
    readIdentities?: (
      input: ConversationIdentityBatchInput,
    ) => Promise<readonly ConversationIdentity[]>
    identityRevision?: number
    searchConversations?: (
      conversation: string,
      query: WorkSearchQuery,
    ) => Promise<WorkSearchResult>
    librarySearchCaller?: string | null
  }>(),
  {
    collapsed: false,
    onScreen: null,
    needsYou: 0,
    agents: null,
    workspaceFolder: null,
    appVersion: null,
    limits: null,
    waiting: null,
  },
)

const emit = defineEmits<{
  /** Open a conversation; the screen decides which surface shows it. */
  select: [sessionId: string]
  readStarred: [entry: LibraryEntry]
  revealLibraryEntry: [entryId: string]
  readConversation: [sessionId: string]
  /** Show the new-conversation surface. Starting it happens there, where the thread begins. */
  newConversation: []
  /**
   * The palette's `place` union must stay a subset: fromPalette passes it straight to this emit.
   */
  go: [
    place:
      'waiting' | 'scheduled' | 'away' | 'sessions' | 'tools' | 'team' | 'providers' | 'settings',
  ]
  /** A person pressed the toggle that collapses or expands the menu. */
  fold: []
}>()

const waitingBadge = computed(() => {
  if (props.needsYouPartial) return props.needsYou > 0 ? `${String(props.needsYou)}*` : '*'
  return props.needsYou > 0 ? String(props.needsYou) : ''
})

const scheduled = useScheduledWork()
const scheduledCount = computed(() => upcomingCount(scheduled.rows.value))

const railMinute = useMinuteClock()
const {
  updatesOpen,
  footerBox,
  footerButton,
  workspacesOpen,
  workspaceDialog,
  versionButton,
  footerName,
  toggleWorkspaces,
  toggleUpdates,
  closeUpdates,
  renamedTo,
  workspaceName,
  workspaceInitial,
} = useRailFooter(props)

const providerNotice = computed(() =>
  props.limits !== null || props.queueLooked
    ? providerStopNotice(props.limits, providerNamesIn(nameOfProvider))
    : null,
)

const {
  hostResumable,
  coverageComplete,
  initialRecent,
  looked,
  listError,
  hearStates,
  refreshListed,
  listed,
  workByHolder,
  rows,
  waitsShort,
} = useRailRows(props, client, railMinute)

const palette = ref<InstanceType<typeof CommandPalette> | null>(null)
/** Only a conversation surface has an on-screen identity; destinations keep activeId too. */
const onScreenId = computed(() => (props.place === null ? props.activeId : null))
const paletteSearchCaller = computed(
  () =>
    listed.value.find((row) => row.sessionId === onScreenId.value)?.sessionId ??
    listed.value[0]?.sessionId ??
    props.librarySearchCaller ??
    initialRecent.value[0]?.sessionId,
)

const stars = useConversationStars()
const starredEntries = computed(
  () => new Map(stars?.entries.value?.map((entry) => [entry.recordId ?? entry.id, entry])),
)
const showStars = computed(() => !props.collapsed && stars?.entries.value !== undefined)
const starredRows = computed((): RailSectionRow[] => {
  if (starredEntries.value.size === 0) return []
  const listedRows = new Map(rows.value.map((row) => [row.sessionId, row]))
  return Array.from(starredEntries.value, ([sessionId, entry]) => {
    const row = listedRows.get(sessionId)
    if (row) return row
    return {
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
    }
  })
})

const { sectionOpen, recentLimit, rowsIdOf, waitingRows, sections, moreRecent } = useRailSections(
  props,
  rows,
  onScreenId,
  coverageComplete,
  initialRecent,
  starredRows,
)

const { identityOf, rowTitle, railView, railCy } = useRailRowViews(
  props,
  sections,
  railMinute,
  workByHolder,
  providerLabel,
)

function openRailRow(section: RailSectionKey, sessionId: string): void {
  const entry = section === 'starred' ? starredEntries.value.get(sessionId) : undefined
  if (entry?.readable) emit('readStarred', entry)
  else if (entry) emit('revealLibraryEntry', entry.id)
  else emit('select', sessionId)
}

function fold(key: RailSectionKey): void {
  sectionOpen[key].value = !sectionOpen[key].value
}

/** Palette actions use the present control fold, not a transcript scrolled into old history. */
const paletteAgent = computed<PaletteAgent | null>(() => {
  const id = onScreenId.value
  if (id === null) return null
  const record =
    props.open.find((each) => each.sessionId === id) ??
    (props.onScreen?.sessionId === id ? props.onScreen : undefined)
  if (!record?.meta) return null
  return {
    provider: record.meta.provider,
    set: record.control.commands.set,
    dropped: record.control.commands.dropped,
  }
})

/** What `says` was last built from, so a move can reuse unchanged entries. */
let saysFrom: { rows: readonly RailRow[]; resumable: typeof hostResumable.value } | null = null
const says = computed((was?: ReadonlyMap<string, RailSays>): ReadonlyMap<string, RailSays> => {
  const now = rows.value
  const resumable = hostResumable.value
  const last = saysFrom
  saysFrom = { rows: now, resumable }
  let host: Map<string, (typeof resumable)[number]> | null = null
  const sayOf = (row: RailRow): RailSays => {
    host ??= new Map(resumable.map((one) => [one.sessionId, one]))
    const one = host.get(row.sessionId)
    const model = one?.reported?.model ?? one?.model ?? null
    const effort = one?.reported?.effort ?? one?.reasoningEffort ?? null
    return keptIfSame(was?.get(row.sessionId), {
      facets: row.facets,
      word: row.word,
      ...(row.detail ? { detail: row.detail } : {}),
      ...(model === null ? {} : { model }),
      ...(effort === null ? {} : { effort }),
    })
  }
  // A move builds entries only for the rows it built again; the rest, and an unchanged map, stay.
  if (was && last?.resumable === resumable && last.rows.length === now.length) {
    let next: Map<string, RailSays> | null = null
    let same = true
    for (let at = 0; at < now.length && same; at += 1) {
      const row = now[at]!
      if (row === last.rows[at]) continue
      same = row.sessionId === last.rows[at]!.sessionId
      const said = same ? sayOf(row) : null
      if (said && said !== was.get(row.sessionId)) (next ??= new Map(was)).set(row.sessionId, said)
    }
    if (same) return next ?? was
  }
  // An unchanged row keeps its entry, and an unchanged rail its map, so its readers stay still.
  return keptIfSame(was, new Map(now.map((row) => [row.sessionId, sayOf(row)])))
})

function fromPalette(action: PaletteNavigation): void {
  if (action.kind === 'select') return emit('select', action.sessionId)
  if (action.kind === 'read-conversation') return emit('readConversation', action.sessionId)
  if (action.kind === 'go') return emit('go', action.place)
  emit('newConversation')
}

defineExpose({
  refreshResumable: (): Promise<void> => refreshListed(),
  /** The screen subscribes to runtime:states and hands each message here. */
  hearStates,
  /** The rail's row ids; the screen keeps drafts for each (sweepDrafts). */
  listedIds: computed(() => rows.value.map((row) => row.sessionId)),
  /** The host's row for one conversation, or `null`; the screen reads its state and `named`. */
  listedOf: (sessionId: string): ListedConversation | null =>
    listed.value.find((row) => row.sessionId === sessionId) ?? null,
  /** `null` until a list read succeeds: not read yet, not empty. */
  theOneList: computed(() => (looked.value ? listed.value : null)),
  listError: computed(() => listError.value),
  /** Each row's facets, word, model and effort by conversation, for the agent panel's cards. */
  says,
})

const platform = platformHere()
</script>

<template>
  <aside class="rail" data-cy="side-rail" :data-collapsed="props.collapsed">
    <div class="brand-row">
      <!-- The crew mark: three circles, the name beside it says what it is. -->
      <div class="brand-mark">
        <img class="crew-mark" :src="crewMark" alt="" data-cy="brand-crew-mark" />
      </div>
      <div class="brand-copy" title="BroCrew · Control room">
        <strong>BroCrew</strong><span>Control room</span>
      </div>
      <!-- ⚠️ **The title names the SURFACE, not a list of verbs** (found in this dispatch's own
           review). It read *"jump to a conversation, reopen one, or export this one"* — three
           promises, each false in a state the app is often in: no conversation on screen means no
           export rows, and a rail with nothing closed offers no reopen. A tooltip enumerating
           controls that are absent is `106` in the prose (`223`: *"naming a gesture a mount has
           switched off is 106 one layer down"*). What is true in every state is that the palette
           lists what is reachable, and the palette's own foot says what it searched.
           ⚠️ **The button and the key run the SAME function**, through the palette's own exposed
           `toggle` — not two callers that each decide what "open" means. `169`'s finding was a
           button and a chord disagreeing about one gesture; the fix there was one predicate, and
           this is the same shape one layer up. ⚑ The label and the `N` hint below it name the
           modifier this computer has, from one helper, so the two cannot disagree. -->
      <button
        class="command-button"
        type="button"
        :title="`Command palette (${chordSaid(platform, 'K')}) — everything you can reach from here, by name`"
        data-cy="command-palette"
        @click="palette?.toggle()"
      >
        {{ chordKeys(platform, 'K') }}
      </button>
      <button
        class="fold-button"
        type="button"
        data-cy="rail-fold"
        :aria-expanded="!props.collapsed"
        :aria-label="props.collapsed ? EXPAND_THE_MENU : COLLAPSE_THE_MENU"
        :title="props.collapsed ? EXPAND_THE_MENU : COLLAPSE_THE_MENU"
        @click="emit('fold')"
      >
        <svg class="icon" :class="{ out: props.collapsed }" aria-hidden="true">
          <use href="#i-chevron" />
        </svg>
      </button>
    </div>

    <!-- ⚠️ **Always mounted, and drawing nothing until ⌘K asks.** The palette owns a window-level
         keydown listener for its whole lifetime — a `v-if` here would mean the key only worked
         once something else had already opened the thing the key exists to open. -->
    <CommandPalette
      ref="palette"
      :conversations="rows"
      :looked="looked"
      :list-error="listError"
      :active-id="onScreenId"
      :agent="paletteAgent"
      :search-caller="paletteSearchCaller"
      :search-conversations="props.searchConversations"
      :profiles="props.agents?.identities"
      @navigate="fromPalette"
    />

    <!-- WIRED — opens the surface a conversation actually starts on. -->
    <div class="rail-primary-action">
      <button
        class="new-conversation-button"
        :class="{ active: props.place === 'new' }"
        type="button"
        data-cy="new-conversation"
        :title="props.collapsed ? 'New conversation' : undefined"
        @click="emit('newConversation')"
      >
        <svg class="icon"><use href="#i-chat" /></svg>
        New conversation
        <span>{{ chordKeys(platform, 'N') }}</span>
      </button>
      <p
        v-if="providerNotice"
        class="rail-live"
        data-cy="rail-live-signal"
        :title="providerNotice.title"
      >
        <span class="rail-live-stopped" data-cy="rail-live-stopped">{{ providerNotice.text }}</span>
      </p>
    </div>

    <div class="rail-scroll">
      <div class="rail-section rail-destinations" style="margin-top: 0">
        <!-- The complete Waiting on you queue and the windowed Recent activity stay separate. -->
        <button
          class="rail-item"
          :class="{ active: props.place === 'waiting' }"
          type="button"
          data-wired="true"
          data-cy="rail-waiting"
          :title="props.collapsed ? 'Waiting on you' : undefined"
          @click="emit('go', 'waiting')"
        >
          <svg class="icon"><use href="#i-bang" /></svg>
          <span class="rail-copy">
            <strong>Waiting on you</strong>
          </span>
          <span
            v-if="waitingBadge"
            class="count badge"
            data-cy="waiting-badge"
            :title="props.needsYouPartial ? PARTIAL_WAITING_COUNT : undefined"
          >
            {{ waitingBadge }}
          </span>
        </button>

        <button
          class="rail-item"
          :class="{ active: props.place === 'scheduled' }"
          type="button"
          data-wired="true"
          data-cy="rail-scheduled"
          :title="props.collapsed ? 'Scheduled' : undefined"
          @click="emit('go', 'scheduled')"
        >
          <svg class="icon"><use href="#i-clock" /></svg>
          <span class="rail-copy">
            <strong>Scheduled</strong>
          </span>
          <span v-if="scheduledCount > 0" class="count" data-cy="scheduled-count">
            {{ scheduledCount }}
          </span>
        </button>

        <button
          class="rail-item"
          :class="{ active: props.place === 'away' }"
          type="button"
          data-wired="true"
          data-cy="rail-away"
          :title="props.collapsed ? 'Recent activity' : undefined"
          @click="emit('go', 'away')"
        >
          <svg class="icon"><use href="#i-activity" /></svg>
          <span class="rail-copy">
            <strong>Recent activity</strong>
          </span>
        </button>

        <button
          v-if="paletteSearchCaller && props.searchConversations"
          class="rail-item"
          type="button"
          data-cy="rail-find-destination"
          :title="props.collapsed ? 'Find a conversation' : undefined"
          @click="palette?.toggle()"
        >
          <svg class="icon"><use href="#i-search" /></svg>
          <span class="rail-copy"><strong>Find a conversation</strong></span>
        </button>

        <!-- WIRED (047) — everything this app knows about, ours and the user's own provider homes
             merged: the list behind it is read from the database and from the real homes, and
             every row it shows is a conversation that exists. -->
        <button
          class="rail-item"
          :class="{ active: props.place === 'sessions' }"
          type="button"
          data-wired="true"
          data-cy="rail-sessions"
          :title="props.collapsed ? 'All conversations' : undefined"
          @click="emit('go', 'sessions')"
        >
          <svg class="icon"><use href="#i-archive" /></svg>
          <span class="rail-copy">
            <!-- Use All conversations because `session-library.ts` includes both `user-home` and `ours` origins. Origin is a filter, not the page's name. Match the rail's conversation vocabulary so one population does not appear to be two different things. -->
            <strong>All conversations</strong>
            <small class="says" :title="conversationsHeld">{{ conversationsHeld }}</small>
          </span>
        </button>

        <!-- 🔴 **570 · the Team destination**, and the section that used to sit lower in this file
             is gone in the same commit — `EXT-008` §4.4: *"The rail says zero and then names three
             agents… the Agents page is where it gets explained, not the rail."*

             ⛔ **One commit, both halves, because either alone is a worse app than today.** Take
             the section out first and a person loses the only thing in the product that names
             their agents; route the page first and leave the section and the app says two
             different things about one subject on one screen. ⚑ The property is written down and
             asserted: *at no commit does a window exist with neither surface.*

             ⚠️ **The noun is `Team` and it was DECIDED, not preferred.** `561` §1 put *Team versus
             Agents* to the designer and refused to pick; v2.10's changelog §7 answered — *"I kept
             Team. It names the durable collection of specialists, including those never run… The
             individual noun stays agent."* ⛔ So this row, the palette row and the page's own `h1`
             all say **Team**, which is `154`'s one-noun rule, and every gesture inside the page
             still says *agent*.

             ⚑ **`#i-bot` is the app's own glyph for an agent** — `AssistantMessage`, `DigestCard`
             and the titlebar draw it for exactly that — and reusing it keeps `IconSprite`'s count
             where it is. ⛔ **No `small.says` sub-line**, for the reason `566` wrote beside the
             row above: `EXT-008` §5 is *"no counts, no `+`, no lists, no explanatory sentences"*,
             and trading a deleted sentence for a new one is not a removal. -->
        <button
          class="rail-item"
          :class="{ active: props.place === 'team' }"
          type="button"
          data-wired="true"
          data-cy="rail-team"
          :title="props.collapsed ? 'Team' : undefined"
          @click="emit('go', 'team')"
        >
          <svg class="icon"><use href="#i-bot" /></svg>
          <span class="rail-copy">
            <strong>Team</strong>
          </span>
        </button>

        <button
          class="rail-item"
          :class="{ active: props.place === 'settings' }"
          type="button"
          data-wired="true"
          data-cy="rail-settings"
          :title="props.collapsed ? 'Settings' : undefined"
          @click="emit('go', 'settings')"
        >
          <svg class="icon"><use href="#i-gear" /></svg>
          <span class="rail-copy">
            <strong>Settings</strong>
          </span>
        </button>
      </div>

      <!-- Work needing you stays above the paged Recent list. -->
      <div class="rail-section rail-conversations" data-wired="true" data-cy="rail-conversations">
        <p
          v-if="!looked && !listError"
          class="rail-empty"
          role="status"
          data-cy="conversations-loading"
          :title="props.collapsed ? 'Loading conversations…' : undefined"
        >
          Loading conversations…
        </p>
        <p
          v-if="listError"
          class="rail-empty err"
          data-cy="conversations-error"
          :title="props.collapsed ? `Could not read the conversations: ${listError}` : undefined"
        >
          Could not read the conversations: {{ listError }}
        </p>
        <section
          v-for="section in sections"
          :key="section.key"
          class="rail-group"
          :data-cy="`rail-section-${section.key}`"
        >
          <p
            v-if="section.key === (waitingRows.length ? 'needs-you' : 'recent')"
            class="section-label rail-other-heading"
            data-cy="rail-other-conversations"
          >
            Other conversations
          </p>
          <!-- A folded section still shows its count and marks the selected conversation. -->
          <button
            class="section-label section-toggle"
            :class="{ active: section.holdsTheOneOnScreen }"
            type="button"
            :data-cy="`rail-toggle-${section.key}`"
            :data-active="section.holdsTheOneOnScreen"
            :aria-expanded="section.open"
            :aria-controls="section.open ? rowsIdOf(section.key) : undefined"
            :title="
              section.holdsTheOneOnScreen ? 'The conversation on screen is in here' : undefined
            "
            @click="fold(section.key)"
          >
            <svg class="icon chev" :class="{ down: section.open }" aria-hidden="true">
              <use href="#i-chevron" />
            </svg>
            <span class="section-name" :title="section.heading">{{ section.heading }}</span>
            <span
              v-if="section.key === 'needs-you'"
              class="count badge"
              data-cy="rail-needs-you"
              :title="`${NEEDS_YOU}: ${section.count}`"
              >{{ section.count }}</span
            >
            <span
              v-else-if="section.count !== null"
              class="count"
              :data-cy="`rail-count-${section.key}`"
              >{{ section.count }}</span
            >
          </button>
          <div
            v-if="section.open"
            :id="rowsIdOf(section.key)"
            class="rail-group-rows"
            :data-cy="`rail-rows-${section.key}`"
          >
            <template v-for="row in section.rows" :key="row.sessionId">
              <p
                v-if="section.workerHeads.has(row.sessionId)"
                class="rail-worker-heading"
                data-cy="rail-worker-heading"
                :data-identity="section.workerHeads.get(row.sessionId)?.identity"
                :data-giver="section.workerHeads.get(row.sessionId)?.giver"
                :title="section.workerHeads.get(row.sessionId)?.label"
              >
                {{ section.workerHeads.get(row.sessionId)?.label }}
              </p>
              <div class="rail-row" :class="{ 'with-star': showStars }">
                <div
                  class="rail-item"
                  :class="{ active: row.sessionId === onScreenId }"
                  :data-worker="row.worker ? true : undefined"
                  role="button"
                  tabindex="0"
                  :data-cy="`open-${section.key === 'starred' ? 'starred' : 'session'}-${row.sessionId}`"
                  :data-session-id="row.sessionId"
                  :data-active="row.sessionId === onScreenId"
                  :aria-label="rowTitle(row)"
                  :aria-description="
                    [
                      row.worker
                        ? workerDescription(row.worker, props.agents?.identities ?? null)
                        : null,
                      row.detail,
                      identityOf(row)?.address,
                      !row.worker && row.named && identityOf(row)
                        ? conversationTitle(row.label, row.named)
                        : null,
                      identityOf(row)?.author?.kind === 'person' ? 'Named by you' : null,
                    ]
                      .filter(Boolean)
                      .join(' ') || undefined
                  "
                  :aria-describedby="
                    !row.brobot && row.opening && !identityOf(row)
                      ? `${section.rowIdPrefix}-opening-${row.sessionId} ${section.rowIdPrefix}-state-${row.sessionId}`
                      : `${section.rowIdPrefix}-state-${row.sessionId}`
                  "
                  :title="
                    props.collapsed
                      ? [
                          row.worker && row.named ? row.label : null,
                          rowTitle(row),
                          !row.brobot ? identityOf(row)?.address : null,
                          row.worker
                            ? workerDescription(row.worker, props.agents?.identities ?? null)
                            : null,
                        ]
                          .filter(Boolean)
                          .join('\n')
                      : row.worker
                        ? workerDescription(row.worker, props.agents?.identities ?? null)
                        : undefined
                  "
                  @click="openRailRow(section.key, row.sessionId)"
                  v-button-keys
                >
                  <ConversationRow
                    :row="railView(row)"
                    :minute="railMinute"
                    :id-prefix="section.rowIdPrefix"
                    layout="contents"
                    :cy="railCy(row)"
                  >
                    <template #lead>
                      <svg v-if="row.facets === null" class="icon" aria-hidden="true">
                        <use href="#i-chat" />
                      </svg>
                      <span
                        v-if="props.collapsed && row.named"
                        class="work-label"
                        aria-hidden="true"
                        :data-cy="`rail-work-label-${row.sessionId}`"
                        >{{ row.named.label }}</span
                      >
                    </template>
                  </ConversationRow>
                </div>
                <ConversationStarButton
                  v-if="showStars"
                  class="rail-star"
                  :target="starredEntries.get(row.sessionId) ?? row.sessionId"
                />
              </div>
            </template>
          </div>
          <button
            v-if="section.key === 'recent' && section.open && moreRecent > 0"
            class="rail-item rail-show-more"
            type="button"
            data-cy="rail-show-more"
            :aria-label="`Show ${moreRecent} more recent conversations`"
            :title="props.collapsed ? `Show ${moreRecent} more` : undefined"
            @click="recentLimit += RECENT_CONVERSATION_PAGE_SIZE"
          >
            <svg class="icon" aria-hidden="true"><use href="#i-chevron" /></svg>
            <span class="rail-copy">Show {{ moreRecent }} more</span>
          </button>
        </section>
        <!-- 🔴 **685 · the waits reading could not read every row** (`676` F-R18a) — so a row above
             reading *idle* may be waiting. ⚑ Once, under the rows it qualifies, and only when one
             of them was drawn from that reading; ⛔ not a `.rail-section` and no heading. -->
        <p v-if="waitsShort" class="rail-unread" data-cy="rail-waits-unread">
          <strong>{{ ROWS_UNREAD_LEAD }}</strong> {{ waitsShort }}
        </p>
        <button
          v-if="paletteSearchCaller && props.searchConversations && !props.collapsed"
          class="rail-item rail-find"
          type="button"
          data-cy="rail-find-conversation"
          @click="palette?.toggle()"
        >
          <svg class="icon"><use href="#i-search" /></svg>
          <span class="rail-copy"><strong>Find a conversation</strong></span>
        </button>
      </div>
    </div>
    <div class="rail-bottom">
      <!-- Workspace actions and app updates have separate controls. -->
      <div ref="footerBox" class="rail-footer-box">
        <div class="rail-footer-controls">
          <button
            ref="footerButton"
            type="button"
            class="rail-footer"
            :title="props.workspaceFolder?.path"
            :aria-label="footerName"
            :aria-expanded="workspacesOpen"
            aria-haspopup="dialog"
            data-cy="rail-workspace"
            @click="toggleWorkspaces"
          >
            <span class="avatar" aria-hidden="true" data-cy="rail-workspace-initial">
              {{ workspaceInitial }}
            </span>
            <span v-if="workspaceName" class="who">
              <strong data-cy="rail-workspace-name">{{ workspaceName }}</strong>
            </span>
          </button>
          <VersionButton
            ref="versionButton"
            :version="props.appVersion"
            :open="updatesOpen"
            :collapsed="props.collapsed"
            @toggle="toggleUpdates"
          />
        </div>
        <div
          v-if="workspacesOpen"
          ref="workspaceDialog"
          class="rail-workspaces"
          data-on-white
          role="dialog"
          aria-label="Workspaces"
          tabindex="-1"
          data-cy="workspace-menu"
        >
          <WorkspacesSection @renamed="(name) => (renamedTo = name)" />
        </div>
        <UpdatesMenu
          v-if="updatesOpen"
          class="rail-updates"
          :version="props.appVersion"
          @close="closeUpdates"
        />
      </div>
    </div>
  </aside>
</template>

<style scoped src="./SideRail.css"></style>
