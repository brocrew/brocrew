<script setup lang="ts">
import { tabDestination } from '../lib/tab-destination'

import { profileItRunsAs, whoIsIn } from '../lib/session-record'
import { computed, ref, useId } from 'vue'
import type {
  AgentIdentity,
  CreatedSession,
  ProviderCapabilityMap,
  RevealResult,
  ConfigFileResult,
  SessionPathTarget,
  SessionRef,
  SessionStatus,
  SetSessionSettingInput,
} from '../../../shared/runtime-ipc'

import { workGivenOutView } from '../lib/work-given-out'
import { changeSet, tabCount } from '../lib/changes'
import {
  attentionTraces,
  DRAWER_TABS,
  RESERVED_TABS,
  type DrawerFit,
  type DrawerTab,
} from '../lib/drawer'
import type { PanelAsset } from '../lib/session-panel'
import type { TranscriptState } from '../lib/transcript'
import type { WorkGivenOutReading } from '../lib/work-given-out'
import { useWhoCalledWhom } from '../composables/useWhoCalledWhom'
import SessionChanges from './SessionChanges.vue'
import SessionInfo from './SessionInfo.vue'
import { keptInThisConversation } from '../lib/standing-grants'
import SessionPanel, { type PanelFromThePane } from './SessionPanel.vue'
import SessionWork from './SessionWork.vue'

/** One drawer, one width and one close toggle for the conversation's side views. */
const props = defineProps<{
  /** ⚑ What the pane knows for the Open tab, handed on whole — see {@link PanelFromThePane}. */
  fromPane?: PanelFromThePane | undefined
  session: CreatedSession
  /** The control projection, not the scrolled fold. */
  state: TranscriptState

  sessionRef: SessionRef | null
  status: SessionStatus | null
  /** Null until the read arrives, and after it fails. */
  capabilities: ProviderCapabilityMap | null
  /** How many things are blocked on the user — the same count the toggle's badge carries. */
  waiting: number
  tab: DrawerTab

  /** How the column sits in the width it was given. `overlay` floats it over the transcript. */
  fit: DrawerFit
  onRevealPath?: (target: SessionPathTarget) => Promise<RevealResult>
  /** The Info panel's Open on a config file. */
  onReadConfigFile?: (name: string) => Promise<ConfigFileResult>
  /** Read by the screen and handed down. null means not read yet, not an empty list. */
  work: WorkGivenOutReading | null
  identities: readonly AgentIdentity[] | null
}>()

const emit = defineEmits<{
  'update:tab': [tab: DrawerTab]
  navigate: [itemId: string]
  compactNow: [intent: 'now' | 'queue']
  openAsset: [asset: PanelAsset]
  refreshConfig: []
  openInstructions: []
  openInputs: []
  openBook: [profileSlug: string]
  setApprovalMode: [mode: 'ask' | 'auto']
  setSessionSetting: [body: SetSessionSettingInput['body']]
  openDocument: [resourceId: string]
}>()

const tabs = computed(() => DRAWER_TABS)
const kept = computed(() => keptInThisConversation(props.state.items))
const reserved = RESERVED_TABS

/**
 * Only the tab dot and cross-tab bar are drawn here; the toggle badge and
 * top-bar pill sit outside, so a drawer cannot hide that something waits.
 */
const traces = computed(() =>
  attentionTraces({
    waiting: props.waiting,
    status: props.status,
    drawerOpen: true,
    tab: props.tab,
  }),
)

/**
 * Not an attention trace: a changed file is not waiting on you, so it stays muted.
 * null, not 0, when nothing changed.
 */
const changed = computed(() => tabCount(changeSet(props.state)))

/** now is the reading's own time, not a clock: only openCount is used here. */
const workView = computed(() =>
  workGivenOutView({
    reading: props.work,
    forConversation: props.session.sessionId,
    identities: props.identities,
    now: props.work?.at ?? 0,
  }),
)

// A conversation run as nobody is named after its provider.
const who = computed(() => whoIsIn(props.session, props.identities))

/** Read from a window-level ref the screen writes, not a prop; nothing here polls. */
const cast = useWhoCalledWhom()

/** Only a files read taken for this conversation; a stale read draws nothing. */
const cardFilesRead = computed(() => {
  const read = cast.cardFiles.value
  return read !== null && read.conversation === props.session.sessionId ? read : null
})

const working = computed(() => workView.value?.openCount ?? null)

const waitingLabel = computed(() =>
  props.waiting === 1 ? '1 waiting on you' : `${props.waiting} waiting on you`,
)

/** Ids that pair each tab with the one panel, minted per mount so two drawers never share one. */
const idBase = useId()
const panelId = `${idBase}-panel`
const tabDomId = (id: DrawerTab): string => `${idBase}-tab-${id}`

/** The strip's one Tab stop: the selected tab. */
const stop = computed<DrawerTab | null>(
  () => tabs.value.find((entry) => entry.id === props.tab)?.id ?? tabs.value[0]?.id ?? null,
)

/** What a person hears for a tab: its name, plus the count or the waiting mark drawn on it. */
function tabName(id: DrawerTab, label: string): string {
  if (id === 'open' && traces.value.tabDot) return `${label}, waiting on you`
  if (id === 'changes' && changed.value) {
    return `${label}, ${changed.value} ${changed.value === 1 ? 'file' : 'files'}`
  }
  if (id === 'work' && working.value) return `${label}, ${working.value} open`
  return label
}

const strip = ref<HTMLElement | null>(null)

/** The tab an arrow, Home or End key moves to, focusing it; null for any other key. */
function steer(event: KeyboardEvent, at: number): DrawerTab | null {
  const to = tabDestination(event.key, at, tabs.value.length, 'edge')
  const next = to === null ? undefined : tabs.value[to]
  if (!next) return null
  event.preventDefault()
  strip.value?.querySelector<HTMLElement>(`[data-cy="drawer-tab-${next.id}"]`)?.focus()
  return next.id
}
</script>

<template>
  <!-- The scrim, and only when the drawer is FLOATING. Docked, this is a column with the transcript
       beside it and there is nothing to dim; floating, it is over running text, and a panel with
       nothing behind it to dim reads as a rendering fault rather than as a layer.
       A sibling of the panel rather than a child so it can sit UNDER it, and rendered here rather
       than by the pane because it is the drawer's own behaviour — the pane should not have to know
       that this column sometimes stops being one. -->
  <div v-if="props.fit === 'overlay'" class="drawer-scrim" aria-hidden="true"></div>

  <aside
    class="session-drawer"
    :class="[`fit-${props.fit}`]"
    data-cy="session-drawer"
    :data-tab="props.tab"
    :data-fit="props.fit"
    :data-waiting="props.waiting"
  >
    <!-- One row, never scrolling, never spilling into a "more" menu — a tab behind an overflow is
         an attention signal you cannot see. Only the ACTIVE tab carries its label (088), which is
         what keeps all six on one row at every width without anything having to decide. -->
    <div ref="strip" class="drawer-tabs" role="tablist" data-cy="drawer-tabs">
      <button
        v-for="(entry, at) in tabs"
        :key="entry.id"
        class="tab"
        :class="{ active: props.tab === entry.id }"
        type="button"
        role="tab"
        :id="tabDomId(entry.id)"
        :aria-selected="props.tab === entry.id"
        :aria-controls="panelId"
        :aria-label="tabName(entry.id, entry.label)"
        :tabindex="stop === entry.id ? 0 : -1"
        :data-cy="`drawer-tab-${entry.id}`"
        :data-active="props.tab === entry.id"
        :title="entry.hint"
        @click="emit('update:tab', entry.id)"
        @keydown="
          (event: KeyboardEvent) => {
            const next = steer(event, at)
            if (next) emit('update:tab', next)
          }
        "
      >
        <svg class="icon"><use :href="entry.icon" /></svg>
        <!-- The active tab alone has a label; brighter `.tab.active` ink reinforces that marker. An underline would repeat the same state. -->
        <span v-if="props.tab === entry.id" class="tab-label">{{ entry.label }}</span>
        <!-- The dot rides the ICON, and since 088 that is not a precaution but the ordinary case:
             five of the six tabs have no label at all, so a label-borne signal would be invisible
             on every tab except the one you are already looking at. -->
        <span
          v-if="entry.id === 'open' && traces.tabDot"
          class="tab-attn"
          data-cy="drawer-tab-attention"
          aria-hidden="true"
        ></span>
        <!-- ⚠️ **The maximum the Changes tab may put on the strip** (092 §2): a `--muted` count of
             touched files on its OWN icon. Inline after the label when this tab is active, a corner
             badge on `#i-diff` otherwise — which is the whole point, since 088 made every non-active
             tab icon-only, so the count has to ride the icon to survive. Absent, never `0`. -->
        <span
          v-if="entry.id === 'changes' && changed"
          class="tab-count"
          data-cy="drawer-tab-count"
          aria-hidden="true"
          >{{ changed }}</span
        >

        <!-- ⚠️ **The maximum the Work tab may put on the strip** (508 §2, inheriting 092 and 086):
             a `--muted` count of OPEN work on its OWN icon, and nothing else. It may not light the
             drawer toggle badge, raise the attention bar, dot any tab, animate, or touch the top
             bar. Absent, never `0`.
             ⛔ **Its own hook, and not `drawer-tab-count`.** That one is the Changes tab's and four
             instruments address it; a second element wearing it would make every one of them read
             whichever tab the query found first. -->
        <span
          v-if="entry.id === 'work' && working"
          class="tab-count"
          data-cy="drawer-tab-work-count"
          aria-hidden="true"
          >{{ working }}</span
        >
      </button>

      <!-- Reserved (078). Dimmed and disabled: the strip that gets laid out is the six-tab one. -->
      <button
        v-for="slot in reserved"
        :key="slot.id"
        class="tab reserved"
        type="button"
        disabled
        :data-cy="`drawer-tab-${slot.id}`"
        :title="`${slot.label} — ${slot.hint}. Reserved; not built yet.`"
      >
        <svg class="icon"><use :href="slot.icon" /></svg>
      </button>
    </div>

    <!-- A waiting card is never MERELY a dot. On any tab that is not where it lives, the drawer
         says what is waiting and offers one click to it — and never moves you there itself. -->
    <div v-if="traces.crossTab" class="attn-bar" data-cy="drawer-attention-bar">
      <svg class="icon"><use href="#i-alert" /></svg>
      <span>{{ waitingLabel }}</span>
      <button
        type="button"
        class="jump"
        data-cy="drawer-show-open"
        @click="emit('update:tab', 'open')"
      >
        Show in Agent
        <svg class="icon arrow"><use href="#i-arrow" /></svg>
      </button>
    </div>

    <div
      :id="panelId"
      class="drawer-body"
      role="tabpanel"
      :aria-labelledby="stop ? tabDomId(stop) : undefined"
    >
      <SessionPanel
        :from-pane="props.fromPane"
        v-if="props.tab === 'open'"
        :state="props.state"
        :who="who"
        :profile="profileItRunsAs(props.session)"
        :session="props.session"
        :capabilities="props.capabilities"
        :on-reveal-path="props.onRevealPath"
        :cast="cast.reading.value"
        :conversation="props.session.sessionId"
        :identities="props.identities"
        :can-open-conversation="cast.goTo.value !== null"
        @navigate="(itemId) => emit('navigate', itemId)"
        @open-asset="(asset) => emit('openAsset', asset)"
        :files="cardFilesRead?.files"
        :files-stale="cardFilesRead !== null && !cardFilesRead.answered"
        @compact-now="(intent) => emit('compactNow', intent)"
        @open-conversation="(conversation) => cast.goTo.value?.(conversation)"
        @open-document="(resourceId) => emit('openDocument', resourceId)"
        @open-inputs="emit('openInputs')"
        @open-book="(profile) => emit('openBook', profile)"
        @set-approval-mode="(mode) => emit('setApprovalMode', mode)"
        @set-session-setting="(body) => emit('setSessionSetting', body)"
      />

      <!-- 🔴 **The work this conversation gave out** (508). ⛔ **Mounted only when its tab is
           selected**, like every other body in this drawer: the reading is polled by
           `RuntimeScreen` either way, so what lazy mounting saves here is the rendering rather than
           the read — and what it BUYS is that the tab's minute clock only ticks while somebody is
           looking at it. -->
      <SessionWork
        v-else-if="props.tab === 'work'"
        :conversation="props.session.sessionId"
        :reading="props.work"
        :identities="props.identities"
      />

      <!-- What the agent did to the working tree (096). `state` is the control projection for the
           same reason the Context popup takes it: this is a statement about the session as it is, not
           about where the reader has scrolled. `capability` supplies the deferred foot's reason and
           never enables it — see `SessionChanges.vue`. -->
      <SessionChanges
        v-else-if="props.tab === 'changes'"
        :state="props.state"
        :capability="props.capabilities?.[props.session.provider]?.rewind ?? null"
      />

      <SessionInfo
        v-else
        :session="props.session"
        :session-ref="props.sessionRef"
        :on-reveal-path="props.onRevealPath"
        :on-read-config-file="props.onReadConfigFile"
        :kept="kept"
        :identities="props.identities"
        @refresh-config="emit('refreshConfig')"
        @open-instructions="emit('openInstructions')"
      />
    </div>
  </aside>
</template>

<style scoped>
.drawer-scrim {
  position: absolute;
  z-index: 5;
  background: var(--overlay-backdrop);
  inset: 0;
}

.session-drawer {
  display: flex;
  /* ⚑ W4.183 · it fills its track: the agent card inside sizes against it (an inline-size
     container), so the drawer cannot take its width from its content. */
  width: 100%;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  border-left: var(--border-width) solid var(--line);
  background-color: var(--drawer-panel-bg-color, var(--drawer-bg));
  background-image: var(--drawer-panel-bg-image, none);
  background-position: var(--drawer-panel-bg-position, 0% 0%);
  background-repeat: var(--drawer-panel-bg-repeat, repeat);
  background-size: var(--drawer-panel-bg-size, auto);
  image-rendering: var(--drawer-panel-bg-rendering, auto);
}

.session-drawer > * {
  image-rendering: auto;
}

/* The breaking point (079 §4): rather than take the transcript below its floor, the drawer stops
   being a column and floats. Opaque, because a translucent panel over running text is unreadable;
   the scrim is the pane's, so the transcript keeps its full width underneath. A theme's panel
   colour may let what is under it through, so the panel stands on the page's own colours — the
   conversation's background over its paper — and never on the transcript it floats over. */
.session-drawer.fit-overlay {
  position: absolute;
  z-index: 6;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(var(--drawer-w-min), 100%);
  background-color: var(--chat-bg);
  background-image:
    var(--drawer-panel-bg-image, none),
    linear-gradient(
      var(--drawer-panel-bg-color, var(--drawer-solid)),
      var(--drawer-panel-bg-color, var(--drawer-solid))
    ),
    linear-gradient(
      var(--conversation-bg-color, transparent),
      var(--conversation-bg-color, transparent)
    );
  background-origin: padding-box, border-box, border-box;
  background-position:
    var(--drawer-panel-bg-position, 0% 0%),
    0 0,
    0 0;
  background-repeat: var(--drawer-panel-bg-repeat, repeat), no-repeat, no-repeat;
  background-size:
    var(--drawer-panel-bg-size, auto),
    100% 100%,
    100% 100%;
  box-shadow: var(--shadow);
}

.drawer-tabs {
  display: flex;
  height: var(--tab-h);
  flex: 0 0 auto;
  align-items: stretch;
  padding: 0 var(--space-4);
  border-bottom: var(--border-width) solid var(--line);
  background-color: var(--drawer-tabs-bg-color, var(--wash-1));
  background-image: var(--drawer-tabs-bg-image, none);
  background-position: var(--drawer-tabs-bg-position, 0% 0%);
  background-repeat: var(--drawer-tabs-bg-repeat, repeat);
  background-size: var(--drawer-tabs-bg-size, auto);
  image-rendering: var(--drawer-tabs-bg-rendering, auto);
  gap: var(--space-1);
}

.drawer-tabs > * {
  image-rendering: auto;
}

.tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  padding: 0 var(--space-5);
  border: 0;
  background: transparent;
  color: var(--muted);
  font-size: var(--type-caption);
  font-weight: var(--fw-medium);
  gap: var(--space-4);
  white-space: nowrap;
}

.tab:hover:not(:disabled) {
  color: var(--text-soft);
}

/*
 * Mark the active tab with its visible label, full text color and bold weight. No underline or reserved underline border is needed.
 */
.tab.active {
  color: var(--text);
  font-weight: var(--fw-bold);
}

.tab .icon {
  width: 15px;
  height: 15px;
}

.tab:disabled {
  color: var(--faint);
  opacity: 0.5;
}

.tab.reserved {
  padding: 0 var(--space-4);
}

.tab-attn {
  position: absolute;
  top: 7px;
  right: 3px;
  width: 7px;
  height: 7px;
  border-radius: var(--radius-pill);
  background: var(--waiting);
  /* A ring in the raised-fill token, so the dot reads as sitting ON the tab rather than merging
     with the glyph behind it. `--panel-2` because it is opaque in BOTH themes — the tab strip's own
     `--wash-1` is translucent and would let the icon show straight through the ring. */
  box-shadow: 0 0 0 2px var(--panel-2); /* raw: ring that separates a dot from what is under it */
}

/*
 * The Changes count (092 §2). `--muted` on a neutral chip, never `--waiting`: this is a tally, and
 * the amber attention channel stays the attention channel's alone. On the ACTIVE tab it sits inline after the label; on any other it is a
 * corner badge on the icon, because 088 left non-active tabs with no label to sit after.
 */
.tab-count {
  position: absolute;
  top: 3px;
  right: 2px;
  display: inline-flex;
  min-width: 14px;
  height: 13px;
  align-items: center;
  justify-content: center;
  padding: 0 3px;
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-pill);
  background: var(--drawer-bg);
  color: var(--muted);
  font: var(--fw-bold) var(--type-caption) / 1 var(--font-mono);
}

.tab.active .tab-count {
  position: static;
  margin-left: 1px;
  background: var(--wash-2);
}

.attn-bar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  padding: var(--space-4) var(--space-6);
  border-bottom: var(--border-width) solid var(--waiting-card-line);
  background: var(--waiting-bg);
  color: var(--waiting-text-label);
  font-size: var(--type-caption);
  font-weight: var(--fw-bold);
  gap: var(--space-4);
}

.attn-bar .icon {
  width: 14px;
  height: 14px;
  color: var(--waiting);
}

.jump {
  display: inline-flex;
  height: 22px;
  align-items: center;
  margin-left: auto;
  padding: 0 var(--space-4);
  border: var(--border-width) solid var(--waiting-pill-border);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--waiting-text-label);
  font-size: var(--type-caption);
  font-weight: var(--fw-bold);
  gap: var(--space-3);
}

.jump:hover {
  background: var(--waiting-card-line);
}

.jump .arrow {
  width: 11px;
  height: 11px;
}

.drawer-body {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  overflow: auto;
  scrollbar-color: var(--scrollbar-thumb) transparent;
  scrollbar-width: thin;
}
</style>
