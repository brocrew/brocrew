<script setup lang="ts">
import { profileItRunsAs, whoIsIn } from '../lib/session-record'
import { computed, useId } from 'vue'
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
import { attentionTraces, DRAWER_TABS, type DrawerFit, type DrawerTab } from '../lib/drawer'
import type { PanelAsset } from '../lib/session-panel'
import type { TranscriptState } from '../lib/transcript'
import type { WorkGivenOutReading } from '../lib/work-given-out'
import { useWhoCalledWhom } from '../composables/useWhoCalledWhom'
import SessionFiles from './SessionFiles.vue'
import SessionInfo from './SessionInfo.vue'
import { keptInThisConversation } from '../lib/standing-grants'
import SessionPanel, { type PanelFromThePane } from './SessionPanel.vue'
import { useMinuteClock } from '../composables/useMinuteClock'
import SessionWork from './SessionWork.vue'
import TabStrip from './TabStrip.vue'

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
  preview?: boolean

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
  openInputs: []
  openBook: [profileSlug: string]
  setApprovalMode: [mode: 'ask' | 'auto']
  setSessionSetting: [body: SetSessionSettingInput['body']]
  openDocument: [resourceId: string]
}>()

const kept = computed(() => keptInThisConversation(props.state.items))

/**
 * Only the tab dot and cross-tab bar are drawn here; the toggle badge and
 * top-bar pill sit outside, so a drawer cannot hide that something waits.
 */
const selected = computed(() => (props.preview ? 'changes' : props.tab))
const traces = computed(() =>
  attentionTraces({
    waiting: props.waiting,
    status: props.status,
    drawerOpen: true,
    tab: selected.value,
  }),
)

const minute = useMinuteClock()
const workView = computed(() =>
  workGivenOutView({
    reading: props.work,
    forConversation: props.session.sessionId,
    identities: props.identities,
    now: selected.value === 'work' ? minute.value : (props.work?.at ?? 0),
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

/** What a person hears for a tab: its name, plus the count or the waiting mark drawn on it. */
function tabName(id: DrawerTab, label: string): string {
  if (id === 'open' && traces.value.tabDot) return `${label}, waiting on you`
  if (id === 'work' && working.value) return `${label}, ${working.value} open`
  return label
}

const tabs = computed(() =>
  DRAWER_TABS.map((entry) => ({ ...entry, name: tabName(entry.id, entry.label) })),
)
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
    :data-tab="selected"
    :data-fit="props.fit"
    :data-waiting="props.waiting"
  >
    <TabStrip
      class="drawer-tabs"
      :model-value="selected"
      :tabs="tabs"
      label="This conversation's panel"
      :tab-id="tabDomId"
      :panel-id="() => panelId"
      cy="drawer-tab-"
      data-cy="drawer-tabs"
      @update:model-value="(one) => emit('update:tab', one)"
    >
      <template #default="{ tab: entry }">
        <span
          v-if="entry.id === 'open' && traces.tabDot"
          class="tab-attn"
          data-cy="drawer-tab-attention"
          aria-hidden="true"
        ></span>
        <span
          v-if="entry.id === 'work' && working"
          class="tab-count"
          data-cy="drawer-tab-work-count"
          aria-hidden="true"
          >{{ working }}</span
        >
      </template>
    </TabStrip>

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
      v-show="!preview"
      :id="preview ? undefined : panelId"
      class="drawer-body"
      role="tabpanel"
      :aria-labelledby="tabDomId(selected)"
    >
      <SessionPanel
        :from-pane="props.fromPane"
        v-if="props.tab === 'open'"
        :state="props.state"
        :who="who"
        :profile="profileItRunsAs(props.session)"
        :session="props.session"
        :capabilities="props.capabilities"
        :cast="cast.reading.value"
        :conversation="props.session.sessionId"
        :identities="props.identities"
        :can-open-conversation="cast.goTo.value !== null"
        @navigate="(itemId) => emit('navigate', itemId)"
        @compact-now="(intent) => emit('compactNow', intent)"
        @open-conversation="(conversation) => cast.goTo.value?.(conversation)"
        @open-document="(resourceId) => emit('openDocument', resourceId)"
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
        :view="workView"
        :capabilities="props.capabilities"
        :identities="props.identities"
      />

      <SessionFiles
        v-else-if="props.tab === 'changes'"
        :key="props.session.sessionId"
        :state="props.state"
        :read="cardFilesRead"
        :can-open="props.fromPane?.canOpenDocument === true"
        @open-asset="emit('openAsset', $event)"
        @open-document="emit('openDocument', $event)"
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
        @open-instructions="emit('openInputs')"
      />
    </div>
    <div
      v-if="preview"
      :id="panelId"
      role="tabpanel"
      :aria-labelledby="tabDomId('changes')"
      class="drawer-body"
      data-cy="panel-preview"
    >
      <slot name="preview" />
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
  /* ⚑ it fills its track: the agent card inside sizes against it (an inline-size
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
  width: var(--drawer-width, 100%);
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

/* One row that slides sideways when the panel is narrow. */
.drawer-tabs {
  flex-wrap: nowrap;
  overflow-x: auto;
  scrollbar-width: thin;
  padding: 0 var(--space-4);
  background-color: var(--drawer-tabs-bg-color, var(--wash-1));
  background-image: var(--drawer-tabs-bg-image, none);
  background-position: var(--drawer-tabs-bg-position, 0% 0%);
  background-repeat: var(--drawer-tabs-bg-repeat, repeat);
  background-size: var(--drawer-tabs-bg-size, auto);
  image-rendering: var(--drawer-tabs-bg-rendering, auto);
}

.drawer-tabs > :deep(*) {
  image-rendering: auto;
}

/* The row's ground is tinted here, so the chosen tab's words take some of the text colour. */
.drawer-tabs > :deep([aria-selected='true']) {
  color: color-mix(in oklab, var(--accent-text) 85%, var(--text));
}

.tab-attn {
  position: absolute;
  top: 7px;
  right: 3px;
  width: 7px;
  height: 7px;
  border-radius: var(--radius-pill);
  background: var(--waiting);
  box-shadow: 0 0 0 2px var(--panel-2); /* raw: ring that separates a dot from what is under it */
}

.tab-count {
  display: inline-grid;
  min-width: 16px;
  height: 16px;
  padding-inline: var(--space-2);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-pill);
  background: var(--wash-2);
  color: var(--text);
  font-size: var(--type-caption);
  line-height: 1;
  place-items: center;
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
