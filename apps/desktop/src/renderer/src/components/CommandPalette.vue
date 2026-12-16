<script setup lang="ts">
import { useProviderLabel } from '../composables/useProviderLabel'
import ConversationRow from './ConversationRow.vue'
import LoadingCards from './LoadingCards.vue'
import type { AgentIdentity } from '../../../shared/runtime-ipc'
import type { WorkSearchQuery, WorkSearchResult } from '../../../shared/work-search'
import { usePaletteSearch, type SearchBand, type SearchRow } from '../composables/usePaletteSearch'
import { useClientApi } from '../client-provider/injection'
import { chordHeld, chordSaid, platformHere } from '../lib/this-computer'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  NO_MATCH_BODY,
  NO_MATCH_ESCAPE,
  SEND_CHORD_REFUSED,
  bandedResults,
  buildCommands,
  groupLabel,
  inGroup,
  noMatchHeading,
  runnable,
  agentNote,
  searchedNote,
  type PaletteAgent,
  type PaletteCommand,
  type PaletteNavigation,
  type PaletteOpenRow,
} from '../lib/command-palette'
import { useOverlays } from '../lib/overlay-store'
import { basenameOf } from '../lib/paths'
import { readableError } from '../lib/session-record'
import { savedTitleOr } from '../lib/conversation-row-view'
import { useConversationIdentities } from '../composables/useConversationIdentities'
import { useWhoCalledWhom } from '../composables/useWhoCalledWhom'
import { TAB_STOPS, isLaidOut, tabStopsIn } from '../lib/tab-stops'
import { useModalDepth } from './OverlayHost.vue'

/**
 * Listens on window in the capture phase, so Escape closes the palette before
 * ConversationPane's bubble-phase Escape handler can interrupt a running turn.
 */

const props = defineProps<{
  /** The rail's own rows, so the palette labels each conversation the way the rail does. */
  conversations: readonly PaletteOpenRow[]
  /** Whether the rail's list reads have answered. `false` ≠ "there are none". */
  looked: boolean
  /**
   * The failed list read's message, or null. `looked` turns true only on success, so without
   * this a failed read would look like one still pending.
   */
  listError: string | null
  activeId: string | null
  /**
   * What the on-screen conversation's agent will answer to, or null. Built by the rail from
   * the session records it holds, not read from the store.
   */
  agent: PaletteAgent | null
  searchCaller?: string | null
  profiles?: readonly AgentIdentity[]
  searchConversations?: (caller: string, query: WorkSearchQuery) => Promise<WorkSearchResult>
}>()

/**
 * Navigation leaves through the rail: SideRail's fromPalette turns each action into one of
 * its own emits.
 */
const emit = defineEmits<{ navigate: [action: PaletteNavigation] }>()

const client = useClientApi()
const overlays = useOverlays()
/**
 * Counts mounted OverlayHost dialogs, which includes dialogs that components raise locally
 * and the overlay store does not hold.
 */
const modals = useModalDepth()

const showing = ref(false)
// Each conversation's saved title, as the rail draws it, from the screen's one title read: asked
// for the listed rows while the palette is open.
const cast = useWhoCalledWhom()
const savedTitles = useConversationIdentities(
  computed(() => (showing.value ? props.conversations.map((row) => row.sessionId) : [])),
  () => cast.readIdentities.value,
  () => cast.identityRevision.value,
)
const titleOf = (row: PaletteOpenRow): string =>
  savedTitleOr(row, savedTitles.value.get(row.sessionId))
const query = ref('')
/**
 * Why the last swallowed send chord did nothing, or null. It is a ref because it answers a
 * key press, not a state the panel can be derived into.
 */
const chordRefusal = ref<string | null>(null)
/**
 * Tracked by row id, not index, because rows can arrive or leave above the cursor (for
 * example when the closed-conversation reads answer after mount). Enter must run the row
 * that is highlighted.
 */
const cursorId = ref<string | null>(null)
const box = ref<HTMLInputElement | null>(null)
/** The panel itself — what the Tab cycle and the scroll-into-view are scoped to. */
const panel = ref<HTMLElement | null>(null)
/** The element focused when this opened, so focus can be given back. */
let opener: HTMLElement | null = null

/** What a person can Tab to in this panel: an element that is not laid out is not a stop. */
const focusable = (): HTMLElement[] => tabStopsIn(panel.value, TAB_STOPS, isLaidOut)

const providerLabel = useProviderLabel()
const commands = computed(() =>
  buildCommands({
    conversations: props.conversations,
    activeId: props.activeId,
    agent: props.agent,
    providerName: providerLabel,
    titleOf,
  }),
)

const profilePicker = ref<HTMLSelectElement | null>(null)
const groupPicker = ref<HTMLInputElement | null>(null)
const clearDateButton = ref<HTMLButtonElement | null>(null)
const searchMore = ref<HTMLButtonElement | null>(null)
const filterToggle = ref<HTMLButtonElement | null>(null)
const exportButton = ref<HTMLButtonElement | null>(null)
/** Folded away until asked for; a count on the button says some are set. */
const filtersOpen = ref(false)
const {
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
} = usePaletteSearch(props, query, showing, titleOf)

const filterCount = computed(
  () =>
    (profile.value !== '' ? 1 : 0) +
    (grouped.value ? 1 : 0) +
    (dates.value.from !== '' ? 1 : 0) +
    (dates.value.to !== '' ? 1 : 0),
)
function clearFilters(): void {
  profile.value = ''
  grouped.value = false
  clearDates()
}
/** The export rows wait until something is typed: "export", or the Export button in the footer. */
const typed = computed(() => query.value.trim() !== '')
const hasExport = computed(() => commands.value.some((row) => row.group === 'this'))
const bands = computed<readonly SearchBand[]>(() => {
  const withoutThis = (list: readonly PaletteCommand[]): PaletteCommand[] =>
    list.filter((row) => typed.value || row.group !== 'this')
  if (!useReader.value) return bandedResults(withoutThis(commands.value), query.value)
  return [
    ...readerBands.value,
    ...bandedResults(
      withoutThis(commands.value).filter((row) => row.group !== 'conversations'),
      query.value,
    ),
  ]
})
function askForExport(): void {
  query.value = 'export'
  void nextTick(() => box.value?.focus())
}

// Keep keyboard selection and pointer actions on the same runnable rows.
const canRun = (row: SearchRow): boolean => row.expandProfile !== undefined || runnable(row)
const shown = computed(() => bands.value.flatMap((band) => band.rows).filter(canRun))

const drawn = computed(() => bands.value.some((band) => band.rows.length > 0))

/**
 * Counts the conversation rows buildCommands produced, which is what was searched, not the
 * length of the conversations prop.
 */
const note = computed(() =>
  searchedNote({
    conversations: inGroup(commands.value, 'conversations').length,
    looked: props.looked,
    // Handed over unconditionally: whether a failure outranks a count is searchedNote's rule.
    failed: props.listError,
  }),
)
const agentSays = computed(() => agentNote(props.agent))

// Keep the selection by row ID when results move.
const current = computed<SearchRow | null>(
  () => shown.value.find((row) => row.id === cursorId.value) ?? shown.value[0] ?? null,
)

/** A new query puts the cursor back on the first row and clears any chord refusal. */
watch(query, () => {
  cursorId.value = null
  chordRefusal.value = null
})

/**
 * Scrolls on every cursor change, including the reset when typing, because .palette-rows
 * scrolls and can hide the highlight. block: 'nearest' leaves a visible row where it is.
 */
watch(current, (row) => {
  if (!row) return
  void nextTick(() => {
    panel.value?.querySelector(`#${CSS.escape(row.id)}`)?.scrollIntoView({ block: 'nearest' })
  })
})

function show(): void {
  // Do not open over an open dialog. A toast says what to do instead of ignoring the key.
  if (modals.value > 0) {
    // Says 'Close' and not 'answer', because the dialog may be a reader with nothing to answer.
    overlays.notify(`Close this panel, then press ${chordSaid(platformHere(), 'K')}.`)
    return
  }
  opener = document.activeElement as HTMLElement | null
  query.value = ''
  cursorId.value = null
  filtersOpen.value = false
  showing.value = true
  void nextTick(() => box.value?.focus())
}

function hide(): void {
  if (!showing.value) return
  showing.value = false
  // A send-chord refusal means nothing once the panel is closed.
  chordRefusal.value = null
  opener?.focus?.()
  opener = null
}

function move(by: number): void {
  const rows = shown.value
  if (rows.length === 0) return
  const at = rows.findIndex((row) => row.id === current.value?.id)
  // Wraps, because a list you can walk off the end of makes you press the other arrow to get back.
  cursorId.value = rows[(Math.max(0, at) + by + rows.length) % rows.length]!.id
}

/**
 * A profile row expands in place. Any other runnable row closes the panel before acting,
 * because navigation changes the surface behind it. Export reports through overlays.notify,
 * a toast that outlives this panel.
 */
function run(command: SearchRow): void {
  if (command.expandProfile !== undefined) {
    profile.value = command.expandProfile
    grouped.value = false
    cursorId.value = null
    return
  }
  // The click side of the rule `shown` applies with canRun: a row that is listed but cannot
  // run does nothing and leaves the panel open.
  if (!runnable(command)) return
  hide()
  if (command.action.kind === 'export') {
    void runExport(command.action.sessionId, command.action.exportKind)
    return
  }
  emit('navigate', command.action)
}

/**
 * Shows the host's note and error text as they are. readableError strips the IPC wrapper
 * ('Error invoking remote method ...').
 */
async function runExport(sessionId: string, exportKind: 'native' | 'bundle'): Promise<void> {
  try {
    const written = await client.sessions.exportSession({ sessionId, exportKind })
    const filename = basenameOf(written.path)
    overlays.notify(filename ? `${filename} — ${written.note}` : written.note, written.path)
  } catch (cause) {
    overlays.notify(`Export failed: ${readableError(cause)}`)
  }
}

/** Uses NO_MATCH_ESCAPE so the button goes where NO_MATCH_BODY says (All conversations). */
function escapeToLibrary(): void {
  hide()
  emit('navigate', NO_MATCH_ESCAPE)
}

/** Close only when the mousedown lands on the backdrop itself, not inside the panel. */
function onBackdrop(event: MouseEvent): void {
  if (event.target === event.currentTarget) hide()
}

/** Claim the palette chord even when a dialog prevents the palette from opening. */
function onKey(event: KeyboardEvent): void {
  if (chordHeld(event, platformHere()) && (event.key === 'k' || event.key === 'K')) {
    event.preventDefault()
    event.stopImmediatePropagation()
    if (showing.value) hide()
    else show()
    return
  }
  if (!showing.value) return

  // The new-conversation chord closes the panel without preventDefault or stopping
  // propagation, leaving the key to RuntimeScreen's own handler.
  if (chordHeld(event, platformHere()) && (event.key === 'n' || event.key === 'N')) {
    hide()
    return
  }

  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    hide()
    return
  }
  const nativeDate = event.target instanceof HTMLInputElement && event.target.type === 'date'
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.stopImmediatePropagation()
    if (event.target === profilePicker.value || nativeDate) return
    event.preventDefault()
    move(event.key === 'ArrowDown' ? 1 : -1)
    return
  }
  if (event.key === 'Enter') {
    if (event.isComposing) return
    // Modified Enter is the composer's send chord. Claim it and explain why it is unavailable
    // here, since a key from the palette cannot reach the composer's sibling textarea.
    if (event.metaKey || event.ctrlKey) {
      event.preventDefault()
      event.stopImmediatePropagation()
      chordRefusal.value = SEND_CHORD_REFUSED
      return
    }
    event.stopImmediatePropagation()
    if (
      nativeDate ||
      event.target === clearDateButton.value ||
      event.target === profilePicker.value ||
      event.target === groupPicker.value ||
      event.target === filterToggle.value ||
      event.target === exportButton.value ||
      event.target === searchMore.value
    )
      return
    event.preventDefault()
    if (current.value) run(current.value)
    // Enter can open the Library on a miss. Use drawn rows here because a visible provider
    // command can have no runnable actions and no Library button.
    else if (
      !drawn.value &&
      (!useReader.value || (searchPage.value && !searchPage.value.next_cursor))
    )
      escapeToLibrary()
    return
  }
  if (event.key === 'Tab') {
    /**
     * Tab cycles through the panel's stops (the no-match state adds a button). This panel is not
     * an OverlayHost, so it needs its own trap.
     */
    event.preventDefault()
    event.stopImmediatePropagation()
    const items = focusable()
    if (items.length === 0) return
    const at = items.indexOf(document.activeElement as HTMLElement)
    // When focus is on none of the stops (for example on body), Tab goes to the first stop
    // and Shift+Tab to the last.
    if (at === -1) {
      ;(event.shiftKey ? items[items.length - 1] : items[0])?.focus()
      return
    }
    const step = event.shiftKey ? -1 : 1
    items[(at + step + items.length) % items.length]?.focus()
  }
}

// Register on mount so rendering the rail in SSR never accesses window.
onMounted(() => window.addEventListener('keydown', onKey, { capture: true }))
onUnmounted(() => window.removeEventListener('keydown', onKey, { capture: true }))

defineExpose({
  // The rail button uses the palette's own toggle.
  toggle: (): void => (showing.value ? hide() : show()),
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="showing"
      class="palette-scrim"
      data-cy="palette-scrim"
      data-chat-theme="light"
      role="dialog"
      aria-modal="true"
      aria-label="Find a conversation"
      @mousedown="onBackdrop"
    >
      <div ref="panel" class="palette" data-cy="palette-panel">
        <div class="palette-box">
          <svg class="icon"><use href="#i-search" /></svg>
          <input
            ref="box"
            v-model="query"
            class="palette-input"
            type="text"
            data-cy="palette-search"
            role="combobox"
            aria-label="Search conversations and destinations"
            title="Searches titles, folders, ids and provider names"
            :aria-expanded="drawn"
            :aria-controls="drawn ? 'palette-rows' : undefined"
            :aria-activedescendant="current ? current.id : undefined"
            maxlength="200"
            placeholder="Find a conversation or go to…"
            autocomplete="off"
            spellcheck="false"
          />
          <button
            v-if="searchAvailable"
            ref="filterToggle"
            type="button"
            class="palette-filters"
            :class="{ on: filterCount > 0 }"
            data-cy="palette-filters"
            aria-controls="palette-filter-row"
            :aria-expanded="filtersOpen"
            @click="filtersOpen = !filtersOpen"
          >
            <svg class="icon"><use href="#i-sliders" /></svg>
            Filters<span v-if="filterCount > 0" class="palette-count">{{ filterCount }}</span>
          </button>
          <span class="palette-chord">esc</span>
        </div>

        <div
          v-if="searchAvailable && filtersOpen"
          id="palette-filter-row"
          class="palette-search-controls"
        >
          <select
            ref="profilePicker"
            v-model="profile"
            aria-label="Profile"
            data-cy="palette-profile-filter"
          >
            <option value="">All profiles</option>
            <option v-for="one in props.profiles" :key="one.id" :value="one.slug">
              {{ one.displayName ?? one.slug }}
            </option>
          </select>
          <label class="palette-profile">
            <input
              ref="groupPicker"
              v-model="grouped"
              type="checkbox"
              data-cy="palette-group-search"
            />
            Group by profile
          </label>
          <label
            v-for="(label, bound) in { from: 'From', to: 'To' }"
            :key="bound"
            class="palette-profile"
          >
            {{ label }}
            <input
              v-model="dates[bound]"
              type="date"
              :aria-invalid="invalidDates || undefined"
              :data-cy="`palette-date-${bound}`"
            />
          </label>
          <button
            v-if="filterCount > 0"
            ref="clearDateButton"
            type="button"
            class="palette-clear"
            data-cy="palette-clear-dates"
            @click="clearFilters"
          >
            Clear
          </button>
        </div>
        <ul
          v-if="drawn"
          id="palette-rows"
          class="palette-rows"
          data-cy="palette-rows-scroll"
          role="listbox"
        >
          <template v-for="band in bands" :key="band.profileGroup?.key ?? band.group">
            <li
              class="palette-band"
              role="presentation"
              :data-cy="band.profileGroup ? 'palette-profile-group' : `palette-band-${band.group}`"
            >
              <template v-if="band.profileGroup">
                {{ band.profileGroup.name }}
                <span v-if="band.profileGroup.matched !== null">
                  · {{ band.profileGroup.matched }}
                </span>
              </template>
              <template v-else>{{ groupLabel(band.group, props.agent) }}</template>
            </li>
            <li
              v-for="row in band.rows"
              :id="row.id"
              :key="row.id"
              class="palette-row"
              :class="{
                current: current?.id === row.id,
                listed: !canRun(row),
                expand: row.expandProfile !== undefined,
              }"
              :role="canRun(row) ? 'option' : 'presentation'"
              :aria-selected="canRun(row) ? current?.id === row.id : undefined"
              :data-cy="`palette-row-${row.id}`"
              :data-current="current?.id === row.id"
              :data-listed="!canRun(row)"
              :title="
                row.group === 'agent' || (useReader && row.group === 'conversations')
                  ? (row.detail ?? undefined)
                  : undefined
              "
              @mousedown.prevent="run(row)"
            >
              <ConversationRow v-if="row.row" form="compact" id-prefix="palette" :row="row.row" />
              <template v-else>
                <strong>{{ row.title }}</strong>
                <small v-if="row.detail">{{ row.detail }}</small>
              </template>
            </li>
          </template>
        </ul>

        <div
          v-else-if="!useReader || (searchPage && !searchPage.next_cursor)"
          class="palette-miss"
          data-cy="palette-no-match"
        >
          <strong>{{
            useReader && searchIncomplete ? 'No matches in the pages read' : noMatchHeading(query)
          }}</strong>
          <p v-if="!useReader">{{ NO_MATCH_BODY }}</p>
          <button
            type="button"
            class="palette-escape"
            data-cy="palette-open-library"
            @click="escapeToLibrary()"
          >
            Open All conversations
          </button>
        </div>

        <p v-if="chordRefusal" class="palette-refused" role="alert" data-cy="palette-chord-refused">
          {{ chordRefusal }}
        </p>
        <p v-if="searchFailed" class="palette-refused" role="alert">{{ searchFailed }}</p>
        <LoadingCards v-if="!useReader && !props.looked && props.listError === null" :count="2" />
        <div class="palette-foot">
          <span class="palette-foot-text">
            <span data-cy="palette-searched">{{ useReader ? searchNote : note }}</span>
            <template v-if="agentSays && !useReader">
              · <span data-cy="palette-agent-note">{{ agentSays }}</span>
            </template>
          </span>
          <button
            v-if="useReader && searchPage?.next_cursor"
            ref="searchMore"
            type="button"
            class="palette-link"
            data-cy="palette-search-more"
            :disabled="searchBusy"
            @click="readConversations(true)"
          >
            {{ grouped ? 'Show more profiles' : 'Show more' }}
          </button>
          <button
            v-if="hasExport && drawn && query.trim().toLowerCase() !== 'export'"
            ref="exportButton"
            type="button"
            class="palette-link"
            data-cy="palette-export"
            @click="askForExport"
          >
            Export this one…
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.palette-search-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  padding: var(--space-4) var(--space-6);
  border-bottom: var(--border-width) solid var(--line);
  background: var(--composer-bg);
  gap: var(--space-3) var(--space-6);
}
.palette-search-controls select,
.palette-profile :is(select, input[type='date']) {
  font: inherit;
  font-size: var(--type-caption);
}
.palette-filters {
  display: inline-flex;
  min-height: 26px;
  align-items: center;
  padding: 0 var(--space-4);
  border: var(--border-width) solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--muted);
  font-size: var(--type-small);
  gap: var(--space-3);
}
.palette-filters .icon {
  width: 14px;
  height: 14px;
}
.palette-filters:hover,
.palette-filters[aria-expanded='true'] {
  background: var(--wash-2);
  color: var(--text);
}
.palette-filters.on {
  color: var(--accent-2-text);
}
.palette-count {
  min-width: 16px;
  padding: 0 var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--accent-fill);
  color: var(--accent-2-text);
  font-size: var(--type-caption);
  font-weight: var(--fw-semibold);
  text-align: center;
}
.palette-clear,
.palette-link {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--accent-2-text);
  font-size: var(--type-caption);
  font-weight: var(--fw-medium);
}
.palette-clear:hover,
.palette-link:hover {
  text-decoration: underline;
}
.palette-row.expand strong {
  color: var(--accent-2-text);
}
.palette-profile {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  color: var(--muted);
  font-size: var(--type-caption);
}
.palette-profile :is(select, input[type='date']) {
  min-width: 0;
  max-width: 100%;
  font: inherit;
}
.palette-scrim {
  position: fixed;
  z-index: 60;
  display: flex;
  justify-content: center;
  padding-top: 12vh;
  backdrop-filter: blur(3px);
  background: var(--overlay-backdrop);
  /* The ink, for the reason written on `OverlayHost`'s backdrop (346): `color` inherits as a
     resolved colour, so a scope that does not re-ask for it hands the chrome's near-white down. */
  color: var(--text);
  inset: 0;
}

/* The panel shell the overlays in this app use, narrower: a palette is read top-to-bottom in one
   column, not laid out. */
.palette {
  display: flex;
  width: min(720px, 94vw);
  max-height: 66vh;
  flex-direction: column;
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-lg);
  background: var(--panel);
  box-shadow: var(--shadow);
  overflow: hidden;
}

.palette-box {
  display: flex;
  min-height: 48px;
  align-items: center;
  padding: 0 var(--space-6);
  border-bottom: var(--border-width) solid var(--line);
  gap: var(--space-5);
}

.palette-box .icon {
  width: 15px;
  height: 15px;
  color: var(--faint);
}

.palette-input {
  min-width: 0;
  flex: 1;
  border: 0;
  background: transparent;
  color: var(--text);
  font-size: var(--type-reading);
}

.palette-input::placeholder {
  color: var(--placeholder);
}

/* The way out, where the eye already is — same register as the composer's own chord hints. */
.palette-chord {
  padding: 0 var(--space-3);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-2xs);
  color: var(--faint);
  font-size: var(--type-caption);
  letter-spacing: var(--tracking-label);
  text-transform: uppercase;
}

.palette-rows {
  min-height: 0;
  padding: var(--space-4);
  margin: 0;
  list-style: none;
  overflow: auto;
  scrollbar-color: var(--scrollbar-thumb) transparent;
  scrollbar-width: thin;
}

.palette-band {
  padding: var(--space-5) var(--space-4) var(--space-2);
  color: var(--faint);
  font-size: var(--type-caption);
  font-weight: var(--fw-section);
  letter-spacing: var(--tracking-wider);
  text-transform: uppercase;
}

.palette-row {
  padding: var(--space-4);
  border: var(--border-width) solid transparent;
  border-radius: var(--radius-md);
  color: var(--muted);
  cursor: default;
}

/* ⛔ Hover and cursor paint the SAME way, because a palette has two pointers — the mouse and the
   arrow keys — and a row that looked different depending on which one reached it would be telling
   a person that Enter does something other than what the highlight says. */
.palette-row:hover,
.palette-row.current {
  border-color: var(--accent-border-weak);
  background: var(--accent-fill);
  color: var(--text);
}

/* ⛔ **A row this palette can only SHOW does not light up** (279 §3), and that is the third thing
   the rule above is about: the highlight means *Enter runs this*, so a row Enter cannot reach must
   never wear it. The hover is cancelled rather than merely unstyled — a `:hover` inherited from the
   selector above would put the accent fill under a mouse on a row that does nothing.

   ⚠️ **The name is `.listed`, and the monospace is the rest of §2's "visibly distinguishable".** A
   provider command is a string you TYPE; drawing it in the same face as a conversation title would
   make two different kinds of thing look like one, which is what the dispatch says teaches the wrong
   model of the app. */
.palette-row.listed:hover {
  border-color: transparent;
  background: transparent;
  color: var(--muted);
}

.palette-row.listed strong {
  color: var(--text-soft);
  font-family: var(--font-mono);
  font-weight: var(--fw-medium);
}

.palette-row strong {
  display: block;
  overflow: hidden;
  color: inherit;
  font-size: var(--type-body);
  font-weight: var(--fw-medium);
  line-height: var(--leading-tight);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.palette-row small {
  display: block;
  overflow: hidden;
  margin-top: var(--space-1);
  color: var(--faint);
  font-size: var(--type-caption);
  line-height: var(--leading-tight);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.palette-miss {
  padding: var(--space-9);
  text-align: center;
}

.palette-miss strong {
  display: block;
  color: var(--text-soft);
  font-size: var(--type-body);
  font-weight: var(--fw-semibold);
}

.palette-miss p {
  margin: var(--space-4) auto 0;
  color: var(--faint);
  font-size: var(--type-caption);
  line-height: var(--leading-snug);
  max-width: 44ch;
}

.palette-escape {
  min-height: 28px;
  padding: 0 var(--space-6);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-md);
  margin-top: var(--space-6);
  background: var(--wash-2);
  color: var(--text-soft);
  font-size: var(--type-small);
  font-weight: var(--fw-semibold);
}

.palette-escape:hover {
  background: var(--wash-5);
  color: var(--text);
}

.palette-foot {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: var(--space-4) var(--space-6);
  gap: var(--space-6);
  border-top: var(--border-width) solid var(--line);
  margin: 0;
  background: var(--composer-bg);
  color: var(--faint);
  font-size: var(--type-caption);
  line-height: var(--leading-snug);
}

.palette-foot-text {
  min-width: 0;
  flex: 1 1 auto;
}

/* ⛔ **A refusal, not a hint** (292 §4). It sits in the same strip as the foot and reads in the
   ordinary text colour rather than `--faint`: the foot describes what was searched and may be
   skimmed past, this answers a key somebody just pressed. ⚑ No new token: `--danger-text` is what
   `PromptComposer`'s `.attach-refused` already uses for exactly this sentence shape — a gesture
   that did not happen, and why. */
.palette-refused {
  padding: var(--space-4) var(--space-6);
  border-top: var(--border-width) solid var(--line);
  margin: 0;
  background: var(--composer-bg);
  color: var(--danger-text);
  font-size: var(--type-caption);
  line-height: var(--leading-snug);
}
</style>
