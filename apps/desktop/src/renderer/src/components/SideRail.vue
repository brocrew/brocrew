<script setup lang="ts">
import NewConversationButton from './NewConversationButton.vue'
import ConversationListStatus from './ConversationListStatus.vue'
import { useAssistantSwitch } from '../composables/useAssistantConversation'
import { useClientApi } from '../client-provider/injection'
import { useProviderNames } from '../composables/useProviderNames'
import { useProviderLabel } from '../composables/useProviderLabel'
import { providerNamesIn } from '../lib/front-door-words'
import type { WhatEachConversationIsWaitingOn } from '../../../shared/task-contracts'

import { chordKeys, chordSaid, platformHere } from '../lib/this-computer'
import BrandLockup from './BrandLockup.vue'
import { computed, ref } from 'vue'
import { PARTIAL_WAITING_COUNT } from '../lib/live-signal'
import type { ListedConversation } from '../lib/conversation-list'
import { RECENT_CONVERSATION_PAGE_SIZE } from '../../../shared/listing-published'
import {
  type ConversationIdentity,
  type ConversationIdentityBatchInput,
} from '../../../shared/conversation-title'
import type { WorkSearchQuery, WorkSearchResult } from '../../../shared/work-search'
import type { PaletteAgent, PaletteNavigation } from '../lib/command-palette'
import { WINDOW_PLACES, type MenuPlace, type PlaceWord } from '../../../shared/window-places'
import type { AgentIdentities, LibraryEntry } from '../../../shared/runtime-ipc'
import { providerStopNotice } from '../lib/live-signal'
import WaitingBadge from './WaitingBadge.vue'
import { ROWS_UNREAD_LEAD } from '../lib/rows-unread'

import type { ProviderLimitsView } from '../lib/persons-queue'
import type { ProviderBlockStore } from '../lib/provider-limit-facts'
import { useMinuteClock } from '../composables/useMinuteClock'
import { useScheduledWork } from '../composables/useScheduledWork'
import { upcomingCount } from '../lib/scheduled-list'
import type { RailSays } from '../composables/useWhoCalledWhom'
import type { AppInfo } from '@brobot2/shared'
import type { SessionRecord } from '../lib/session-record'
import ConversationGroup from './ConversationGroup.vue'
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
  starredRailRows,
  useRailSections,
  type RailSectionKey,
} from '../composables/useRailSections'

const client = useClientApi()
const nameOfProvider = useProviderNames(client)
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
  go: [place: MenuPlace]
  /** A person pressed the toggle that collapses or expands the menu. */
  fold: []
}>()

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
  rows,
  waitsShort,
} = useRailRows(props, () => client.sessions, railMinute)

const palette = ref<InstanceType<typeof CommandPalette> | null>(null)

type Destination = {
  cy: string
  glyph: string
  label: string
  /** Absent for Find a conversation, which toggles the palette: no active state, no wired marker. */
  go?: MenuPlace
}
const FIND: Destination = {
  cy: 'rail-find-destination',
  glyph: 'search',
  label: 'Find a conversation',
}
const destinations: readonly Destination[] = (Object.keys(WINDOW_PLACES) as PlaceWord[]).flatMap(
  (go) => {
    const place = WINDOW_PLACES[go]
    if (go === 'new' || !('menuIcon' in place)) return []
    const row = { go, cy: `rail-${go}`, glyph: place.menuIcon, label: place.name }
    return go === 'sessions' ? [FIND, row] : [row]
  },
)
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
const starredEntries = computed(() => stars?.rows.value ?? new Map<string, LibraryEntry>())
const showStars = computed(() => !props.collapsed && stars?.rows.value !== undefined)
/** The assistant's conversation opens from its own window, and stands in no section here. */
const assistant = useAssistantSwitch()
function besideTheAssistant<Row extends { readonly sessionId: string }>(all: readonly Row[]) {
  const its = assistant?.conversation.value
  return its ? all.filter(({ sessionId }) => sessionId !== its) : all
}
const listedRows = computed(() => besideTheAssistant(rows.value))
const starredRows = computed(() =>
  besideTheAssistant(starredRailRows(starredEntries.value, rows.value)),
)

const { sectionOpen, recentLimit, rowsIdOf, sections, moreRecent } = useRailSections(
  props,
  listedRows,
  onScreenId,
  coverageComplete,
  initialRecent,
  starredRows,
)

const { identityOf, rowTitle, railView, railCy } = useRailRowViews(
  props,
  sections,
  railMinute,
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
      title: rowTitle(row),
      ...(row.detail ? { detail: row.detail } : {}),
      ...(row.elsewhere ? { elsewhere: true as const } : {}),
      ...(row.server ? { server: row.server } : {}),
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
      if (row === last.rows[at] && rowTitle(row) === was.get(row.sessionId)?.title) continue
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
      <BrandLockup subtitle="Control room" />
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
        aria-label="Command palette"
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

    <div class="rail-primary-action">
      <!-- What waits on the person stays in sight, above the part that scrolls. -->
      <button
        class="rail-item"
        :class="{ active: props.place === 'waiting' }"
        type="button"
        data-wired="true"
        data-cy="rail-waiting"
        :aria-label="
          props.collapsed || props.needsYouPartial
            ? [WINDOW_PLACES.waiting.name, props.needsYou || ''].join(' ').trim()
            : undefined
        "
        :aria-description="props.needsYouPartial ? PARTIAL_WAITING_COUNT : undefined"
        :title="props.collapsed ? WINDOW_PLACES.waiting.name : undefined"
        @click="emit('go', 'waiting')"
      >
        <svg class="icon"><use href="#i-bang" /></svg>
        <span class="rail-copy">
          <strong>{{ WINDOW_PLACES.waiting.name }}</strong>
        </span>
        <WaitingBadge :count="props.needsYou" :partial="props.needsYouPartial" />
      </button>
      <!-- WIRED — opens the surface a conversation actually starts on. -->
      <NewConversationButton
        :class="{ active: props.place === 'new' }"
        :collapsed="props.collapsed"
        :shortcut="chordKeys(platform, 'N')"
        data-cy="new-conversation"
        :title="props.collapsed ? 'New conversation' : undefined"
        @click="emit('newConversation')"
      />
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
        <template v-for="item in destinations" :key="item.cy">
          <button
            v-if="item.go || (paletteSearchCaller && props.searchConversations)"
            class="rail-item"
            :class="{ active: item.go !== undefined && props.place === item.go }"
            type="button"
            :data-wired="item.go ? 'true' : undefined"
            :data-cy="item.cy"
            :title="props.collapsed ? item.label : undefined"
            @click="item.go ? emit('go', item.go) : palette?.toggle()"
          >
            <svg class="icon"><use :href="`#i-${item.glyph}`" /></svg>
            <span class="rail-copy">
              <strong>{{ item.label }}</strong>
            </span>
            <span
              v-if="item.go === 'scheduled' && scheduledCount > 0"
              class="count"
              data-cy="scheduled-count"
            >
              {{ scheduledCount }}
            </span>
          </button>
        </template>
      </div>

      <!-- Work needing you stays above the paged Recent list. -->
      <div class="rail-section rail-conversations" data-wired="true" data-cy="rail-conversations">
        <ConversationListStatus
          class="rail-empty"
          :loading="!looked"
          :error="listError"
          :collapsed="props.collapsed"
        />
        <ConversationGroup
          v-for="section in sections"
          :key="section.key"
          :section="section"
          :rows-id="rowsIdOf(section.key)"
          :collapsed="props.collapsed"
          :views="{ identityOf, rowTitle, railView, railCy }"
          :on-screen-id="onScreenId"
          :agents="props.agents"
          :rail-minute="railMinute"
          :show-stars="showStars"
          :starred-entries="starredEntries"
          :more-recent="moreRecent"
          @more="recentLimit += RECENT_CONVERSATION_PAGE_SIZE"
          @select="openRailRow"
          @fold="fold(section.key)"
        />

        <!-- 🔴 **685 · the waits reading could not read every row** (`676` F-R18a) — so a row above
             reading *idle* may be waiting. ⚑ Once, under the rows it qualifies, and only when one
             of them was drawn from that reading; ⛔ not a `.rail-section` and no heading. -->
        <p v-if="waitsShort" class="rail-unread" data-cy="rail-waits-unread">
          <strong>{{ ROWS_UNREAD_LEAD }}</strong> {{ waitsShort }}
        </p>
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
          <WorkspacesSection />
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
