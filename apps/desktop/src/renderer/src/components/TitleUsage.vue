<script setup lang="ts">
import { onBeforeUnmount, ref, useId, useTemplateRef } from 'vue'
import {
  amountWords,
  useConnectionUsage,
  type ConnectionUsage,
} from '../composables/useConnectionUsage'
import { useClientProviders } from '../client-provider/injection'
import { useModelLists } from '../composables/useModelLists'
import { useProviderConnections } from '../composables/useProviderConnections'
import { useProviderNames } from '../composables/useProviderNames'
import { usagePanelOpen } from '../composables/useUsageDoors'
import { useWhoCalledWhom } from '../composables/useWhoCalledWhom'
import { providerNamesIn } from '../lib/front-door-words'
import { isNotCurrent, timeGone } from '../lib/usage-limit'
import ProviderLabel from './ProviderLabel.vue'
import UsageCards from './UsageCards.vue'
import WorkingCount from './WorkingCount.vue'

const client = useClientProviders()
const nameOfProvider = useProviderNames(client)
const connections = useProviderConnections()
/** The window's model lists, whose answers name the set-up connections; nothing is read for them here. */
const lists = useModelLists(client)
const { groups, totals, description, clock } = useConnectionUsage(
  () => providerNamesIn(nameOfProvider),
  () => connections.value,
  // The held answer keeps its connections while a later read is out or has failed.
  (provider) => {
    const held = lists.held(provider)
    return held?.state === 'answered' ? (held.connections ?? []) : []
  },
)
const cast = useWhoCalledWhom()
const panelId = `title-usage-${useId()}`
const panel = useTemplateRef<HTMLElement>('panel')
/** The connection whose card is open in the panel. */
const openKey = ref<string | null>(null)

function openAt(key: string): void {
  openKey.value = key
  if (!panel.value?.matches(':popover-open')) panel.value?.showPopover()
}

function toggled(event: Event): void {
  usagePanelOpen.value = (event as ToggleEvent).newState === 'open'
  if (usagePanelOpen.value) cast.readAtWork.value?.()
}
onBeforeUnmount(() => (usagePanelOpen.value = false))

function holdsShown(group: (typeof groups.value)[number]): boolean {
  return group.agents.some((row) => row.sessionId === cast.shownConversation.value)
}

/** The windows a pill draws a bar for: an unsaid amount has none, which would read as nothing used. */
function barred(group: ConnectionUsage) {
  return group.windows.filter((window) => window.reading.usedPercent !== null)
}

/** Whether a window's usage is ahead of its time, by the panel's own rule. */
function isAhead(window: ConnectionUsage['windows'][number]): boolean {
  return timeGone(window.reading, clock.value)?.ahead === true
}

/** Closes the panel, then goes where the person pressed. */
function leave(go: () => void): void {
  panel.value?.hidePopover()
  go()
}
</script>

<template>
  <div class="title-usage">
    <div class="pills">
      <button
        v-for="group in groups.filter((one) => one.agents.length > 0)"
        :key="group.key"
        type="button"
        class="pill"
        :class="{ shown: holdsShown(group), open: openKey === group.key }"
        :data-cy="`usage-pill-${group.key}`"
        :aria-label="group.words"
        :title="group.words"
        aria-haspopup="dialog"
        @click="openAt(group.key)"
      >
        <span class="pill-name">
          <ProviderLabel :provider="group.provider" /> <strong>{{ group.connectionName }}</strong>
        </span>
        <span
          v-if="group.onThePreviousAccount.size > 0"
          class="left-behind"
          data-cy="usage-pill-previous-account"
        ></span>
        <WorkingCount class="pill-count" :count="group.working.length" compact />
        <span
          v-if="!(group.onServer || group.unmetered) || group.tightest || group.atItsLimit"
          class="pill-usage"
          :class="{
            historical:
              !group.atItsLimit && group.tightest && isNotCurrent(group.tightest.reading, clock),
            ahead: group.tightest && isAhead(group.tightest),
            limit: group.atItsLimit,
          }"
        >
          <span v-if="group.kind === 'API key'" class="pill-figure">API key</span>
          <template v-else-if="group.tightest">
            <span class="pill-bars" aria-hidden="true">
              <span
                v-for="window in barred(group)"
                :key="window.short"
                class="pill-bar"
                :class="{
                  historical: isNotCurrent(window.reading, clock),
                  ahead: isAhead(window),
                }"
                :style="{ '--used': `${window.reading.usedPercent}%` }"
              />
            </span>
            <span class="pill-figure">{{ amountWords(group.tightest.reading, clock) }}</span>
          </template>
          <span v-else class="pill-figure">{{ group.atItsLimit ? 'At limit' : '?' }}</span>
        </span>
      </button>
    </div>
    <span v-if="totals.memory" class="memory" data-cy="app-usage-memory">{{ totals.memory }}</span>
    <button
      type="button"
      class="all"
      data-cy="app-usage"
      :popovertarget="panelId"
      aria-haspopup="dialog"
      :aria-label="description"
      :title="description"
      @click="openKey = null"
    >
      <svg class="icon" aria-hidden="true"><use href="#i-chevron" /></svg>
    </button>
  </div>
  <div
    :id="panelId"
    ref="panel"
    class="usage-panel"
    popover="auto"
    role="dialog"
    aria-label="Usage and agents"
    data-cy="app-usage-cards"
    @toggle="toggled"
  >
    <UsageCards
      :groups="groups"
      :totals="totals"
      :clock="clock"
      :open-key="openKey"
      @update:open-key="(key) => (openKey = key)"
      @open="(conversation) => leave(() => cast.goTo.value?.(conversation))"
      @connections="leave(() => cast.openConnections.value?.())"
    />
  </div>
</template>

<style scoped>
.title-usage {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-4);
  color: var(--titlebar-ink, var(--chrome-text));
  font: var(--fw-medium) var(--type-caption) / 1 var(--font-sans);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* The pills give way first; the memory and the arrow stay whole. */
.pills {
  display: flex;
  overflow: hidden;
  min-width: 0;
  gap: var(--space-4);
}

.pill,
.all {
  height: 22px;
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  font: inherit;
  -webkit-app-region: no-drag;
}

.pill {
  display: flex;
  overflow: hidden;
  min-width: 0;
  align-items: center;
  gap: var(--space-3);
  padding: 0 var(--space-4);
}

.pill.shown {
  border-color: var(--accent-border);
}

.pill.open,
.pill:hover,
.all:hover {
  background: var(--wash-4);
}

.pill-name {
  overflow: hidden;
  min-width: 0;
  text-overflow: ellipsis;
}

/* Agents are left on the account before; the pill's own words say how many. */
.left-behind {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: var(--radius-pill);
  background: var(--waiting);
}

.pill-count {
  flex: none;
  padding: var(--space-1) var(--space-3);
  border-radius: var(--radius-xs);
  background: var(--accent-fill-strong);
  font-weight: var(--fw-bold);
}

.pill-usage {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-3);
}

.pill-bars {
  display: grid;
  width: 24px;
  gap: var(--space-1);
}

.pill-bar {
  height: var(--space-1);
  background: linear-gradient(to right, var(--accent) var(--used), var(--line-strong) var(--used));
}

/* Drawn as the panel draws such a window: muted. */
.pill-usage.historical {
  color: var(--titlebar-ink, var(--muted));
  opacity: 0.6;
}

.pill-bar.historical {
  background: linear-gradient(to right, var(--muted) var(--used), var(--line-strong) var(--used));
}

/* Amber where usage is ahead of its time; at the connection's limit the figure is filled. */
.pill-usage.ahead .pill-figure {
  color: var(--titlebar-waiting, var(--waiting));
}

.pill-bar.ahead {
  background: linear-gradient(
    to right,
    var(--titlebar-waiting, var(--waiting)) var(--used),
    var(--line-strong) var(--used)
  );
}

.pill-usage.limit .pill-figure {
  padding: var(--space-1) var(--space-3);
  border-radius: var(--radius-xs);
  background: var(--titlebar-waiting, var(--waiting));
  color: var(--waiting-ink);
}

.memory {
  flex: none;
}

.all {
  display: grid;
  flex: none;
  width: 22px;
  padding: 0;
  place-items: center;
}

.all .icon {
  width: var(--icon-sm);
  height: var(--icon-sm);
  transform: rotate(90deg);
}

/* Top right, under the title bar; a short window scrolls its middle. */
.usage-panel {
  position: fixed;
  width: min(560px, calc(100vw - 2rem));
  max-height: calc(100vh - var(--titlebar-h) - var(--space-6));
  padding: var(--space-6);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius);
  margin: 0;
  background: var(--panel);
  box-shadow: var(--shadow-menu);
  color: var(--text);
  inset: var(--titlebar-h) var(--space-4) auto auto;
  -webkit-app-region: no-drag;
}

.usage-panel:popover-open {
  display: flex;
  flex-direction: column;
}
</style>
