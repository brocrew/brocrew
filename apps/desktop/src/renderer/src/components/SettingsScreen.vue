<script lang="ts">
/** Opens Settings where a press on the menu asks for it; false for every other destination. */
export function openedFromMenu(
  destination: string,
  current: SettingsTab,
  open: (tab: SettingsTab) => void,
): destination is 'tools' | 'plugins' | 'providers' | 'settings' {
  if (destination === 'tools' || destination === 'plugins' || destination === 'providers') {
    open(destination)
  } else if (destination === 'settings') {
    // The Plugins row has its own tab, so Settings opens on another.
    open(current === 'plugins' ? 'providers' : current)
  } else return false
  return true
}
</script>

<script setup lang="ts">
import { tabDestination } from '../lib/tab-destination'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useClientApi, useClientProviders } from '../client-provider/injection'
import type { Provider, ProviderCapabilityMap } from '../../../shared/runtime-ipc'
import type { ProviderLimitsView } from '../lib/persons-queue'
import type { AgentStore } from '../lib/agent-store'
import { useAttentionSignals } from '../composables/useAttentionSignals'
import { useLogging } from '../composables/useLogging'
import { useDockLabel } from '../composables/useDockLabel'
import {
  DOCK_LABEL_COLOURS,
  DOCK_LABEL_MAX,
  type DockLabelColour,
} from '../../../shared/dock-label'
import { platformHere } from '../lib/this-computer'
import { askMeansByDefault } from '../lib/approval-mode'
import { useProviderNames } from '../composables/useProviderNames'
import ProvidersScreen from './ProvidersScreen.vue'
import LoadingCards from './LoadingCards.vue'
import ToolsRegister from './ToolsRegister.vue'
import ThemesSection from './ThemesSection.vue'
import StorageSection from './StorageSection.vue'
import SkillsSection from './SkillsSection.vue'
import PluginsSection from './PluginsSection.vue'
import RecoveryCopiesSection from './RecoveryCopiesSection.vue'
import PhoneAccessSection from './PhoneAccessSection.vue'
import type { PluginsClient } from '../../../shared/plugin-settings'

export type SettingsTab =
  'providers' | 'tools' | 'skills' | 'plugins' | 'themes' | 'general' | 'storage'

const props = withDefaults(
  defineProps<{
    setupProvider?: Provider | null
    setupForSignIn?: boolean
    tab?: SettingsTab
    capabilities: ProviderCapabilityMap | null
    warnings: ProviderLimitsView | null
    clock: number
    store?: AgentStore
    toolsNow?: number
    plugins?: PluginsClient
  }>(),
  { tab: 'providers', store: undefined, toolsNow: undefined },
)

const emit = defineEmits<{
  'update:tab': [tab: SettingsTab]
  authChanged: [profileId: string]
  usageMoved: []
  addServer: []
}>()

const client = useClientApi()
const providerName = useProviderNames(useClientProviders())
/** Null until the app has answered whether there are plugins. */
const pluginsHere = ref<boolean | null>(props.plugins ? true : null)
let live = true
onUnmounted(() => {
  live = false
})
onMounted(async () => {
  if (props.plugins) return
  let available = false
  try {
    const answer = await client.plugins.request({ kind: 'availability' })
    available = Boolean(answer?.ok && answer.available)
  } catch {
    /* keep the unavailable feature hidden */
  }
  if (live) pluginsHere.value = available
})
// Until then a press on Plugins stays on Plugins, so Providers is never drawn on the way there.
const activeTab = computed(() =>
  props.tab === 'plugins' && pluginsHere.value === false ? 'providers' : props.tab,
)
// Where there are none, Providers is what shows, so it is what gets chosen and marked.
watch([pluginsHere, () => props.tab], ([here, tab]) => {
  if (here === false && tab === 'plugins') emit('update:tab', 'providers')
})
const allTabs: readonly { id: SettingsTab; label: string }[] = [
  { id: 'providers', label: 'Providers' },
  { id: 'tools', label: 'Tools' },
  { id: 'skills', label: 'Skills' },
  { id: 'plugins', label: 'Plugins' },
  { id: 'themes', label: 'Themes' },
  { id: 'general', label: 'General' },
  { id: 'storage', label: 'Storage' },
]
const tabs = computed(() =>
  allTabs.filter(
    (tab) => tab.id !== 'plugins' || pluginsHere.value || activeTab.value === 'plugins',
  ),
)
const attentionSignals = useAttentionSignals(client.desktop.attentionPreference)
const logging = useLogging()
const approvalSaving = ref(false)
const approvalError = ref<string | null>(null)
async function saveApprovalDefault(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  if (!props.store) return
  const requested = input.checked ? 'auto' : 'ask'
  input.checked = props.store.identities.value?.defaultApprovalMode === 'auto'
  approvalSaving.value = true
  approvalError.value = null
  try {
    approvalError.value = await props.store.setApprovalDefault(requested)
  } finally {
    approvalSaving.value = false
    input.checked = props.store.identities.value?.defaultApprovalMode === 'auto'
  }
}

// The Dock label is the Mac's for now: no other desktop shows it.
const dockLabelHere = /mac/i.test(platformHere())
const dockLabel = useDockLabel()

function typeDockLabel(event: Event): void {
  const input = event.target as HTMLInputElement
  input.value = dockLabel.enter(input.value)
}

/** The switch shows the saved value again when a save fails and nothing changed. */
async function dockLabelSwitch(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  await dockLabel.turn(input.checked)
  input.checked = dockLabel.label.value?.on ?? true
}

async function dockLabelKey(event: KeyboardEvent, colour: DockLabelColour): Promise<void> {
  const by =
    event.key === 'ArrowRight' || event.key === 'ArrowDown'
      ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
        ? -1
        : 0
  if (by === 0) return
  event.preventDefault()
  const next = dockLabel.step(colour, by)
  // Focus moves at once, as the keys ask, never after the save: a person may have moved on by then.
  const group = (event.currentTarget as HTMLElement).parentElement
  group?.querySelector<HTMLButtonElement>(`[data-colour="${next}"]`)?.focus()
  await dockLabel.choose(next)
}
const attentionHelp = /win/i.test(platformHere())
  ? 'Flash the taskbar button and show the count.'
  : /mac/i.test(platformHere())
    ? 'Bounce the Dock icon once and show the count.'
    : 'Show the count on the app icon in the background, where supported.'

/** The link goes away with its page, so the focus moves to the tab it opened. */
async function openPlugins(): Promise<void> {
  emit('update:tab', 'plugins')
  await nextTick()
  document.getElementById('settings-tab-plugins')?.focus()
}

async function tabKey(event: KeyboardEvent, current: SettingsTab): Promise<void> {
  const at = tabs.value.findIndex((item) => item.id === current)
  const next = tabDestination(event.key, at, tabs.value.length)
  if (next === null || next < 0) return
  event.preventDefault()
  const parent = (event.currentTarget as HTMLElement).parentElement
  emit('update:tab', tabs.value[next]!.id)
  await nextTick()
  parent?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
}
</script>

<template>
  <section class="settings-surface" data-cy="settings-screen" data-chat-theme="light">
    <header class="settings-heading">
      <span class="settings-icon" aria-hidden="true"
        ><svg class="icon"><use href="#i-gear" /></svg
      ></span>
      <h1>Settings</h1>
    </header>
    <div class="settings-tabs" role="tablist" aria-label="Settings sections">
      <button
        v-for="item in tabs"
        :key="item.id"
        :id="`settings-tab-${item.id}`"
        type="button"
        role="tab"
        :aria-selected="activeTab === item.id"
        :aria-controls="`settings-panel-${item.id}`"
        :tabindex="activeTab === item.id ? 0 : -1"
        :data-cy="`settings-tab-${item.id}`"
        @click="emit('update:tab', item.id)"
        @keydown="tabKey($event, item.id)"
      >
        {{ item.label }}
      </button>
    </div>
    <div
      v-if="activeTab === 'providers'"
      id="settings-panel-providers"
      class="settings-content"
      role="tabpanel"
      aria-labelledby="settings-tab-providers"
    >
      <ProvidersScreen
        :setup-provider="props.setupProvider"
        :setup-for-sign-in="props.setupForSignIn"
        :capabilities="props.capabilities"
        :warnings="props.warnings"
        :clock="props.clock"
        @auth-changed="(profileId) => emit('authChanged', profileId)"
        @usage-moved="emit('usageMoved')"
      />
    </div>
    <div
      v-else-if="activeTab === 'tools'"
      id="settings-panel-tools"
      class="settings-content"
      role="tabpanel"
      aria-labelledby="settings-tab-tools"
    >
      <ToolsRegister
        :store="props.store"
        :capabilities="props.capabilities"
        :now="props.toolsNow"
        :plugins-here="pluginsHere === true"
        @add-server="emit('addServer')"
        @open-plugins="openPlugins"
      />
    </div>
    <div
      v-else-if="activeTab === 'skills'"
      id="settings-panel-skills"
      class="settings-content settings-simple"
      role="tabpanel"
      aria-labelledby="settings-tab-skills"
    >
      <SkillsSection />
    </div>
    <div
      v-else-if="activeTab === 'plugins'"
      id="settings-panel-plugins"
      class="settings-content settings-simple"
      role="tabpanel"
      aria-labelledby="settings-tab-plugins"
    >
      <PluginsSection v-if="pluginsHere" :client="props.plugins" />
    </div>
    <div
      v-else-if="activeTab === 'themes'"
      id="settings-panel-themes"
      class="settings-content settings-simple"
      role="tabpanel"
      aria-labelledby="settings-tab-themes"
    >
      <ThemesSection />
    </div>
    <div
      v-else-if="activeTab === 'storage'"
      id="settings-panel-storage"
      class="settings-content settings-simple"
      role="tabpanel"
      aria-labelledby="settings-tab-storage"
    >
      <StorageSection />
    </div>
    <div
      v-else
      id="settings-panel-general"
      class="settings-content settings-simple general-panel"
      role="tabpanel"
      aria-labelledby="settings-tab-general"
    >
      <section v-if="props.store" class="setting-card" data-cy="settings-approval-default">
        <div class="bb-setting-copy">
          <h2 id="settings-approval-label">New conversations</h2>
          <p>
            {{
              props.store.identities.value?.defaultApprovalMode === 'auto'
                ? 'Runs without asking.'
                : askMeansByDefault(props.capabilities, providerName)
            }}
          </p>
          <p v-if="approvalError" role="alert">{{ approvalError }}</p>
        </div>
        <span>Ask</span
        ><input
          type="checkbox"
          class="bb-switch"
          role="switch"
          aria-label="Auto for new conversations"
          data-cy="settings-approval-switch"
          :checked="props.store.identities.value?.defaultApprovalMode === 'auto'"
          :disabled="approvalSaving || !props.store.identities.value"
          @change="saveApprovalDefault"
        /><span>Auto</span>
      </section>
      <RecoveryCopiesSection />
      <PhoneAccessSection />
      <section class="setting-card" data-cy="attention-signals">
        <span class="setting-icon" aria-hidden="true"
          ><svg class="icon"><use href="#i-bang" /></svg
        ></span>
        <div class="bb-setting-copy">
          <h2 id="settings-attention-label">Show when something needs you</h2>
          <p id="settings-attention-help">{{ attentionHelp }}</p>
        </div>
        <input
          v-model="attentionSignals"
          type="checkbox"
          class="bb-switch"
          role="switch"
          data-cy="attention-signals-switch"
          aria-labelledby="settings-attention-label"
          aria-describedby="settings-attention-help"
        />
      </section>
      <section v-if="dockLabelHere" class="setting-card dock-label-card" data-cy="dock-label">
        <div class="dock-label-head">
          <span class="setting-icon" aria-hidden="true"
            ><svg class="icon"><use href="#i-square" /></svg
          ></span>
          <div class="bb-setting-copy">
            <h2 id="settings-dock-label-label">Dock label</h2>
            <p id="settings-dock-label-help">Workspace Dock label and colour</p>
          </div>
          <input
            :checked="dockLabel.label.value?.on ?? true"
            :disabled="!dockLabel.label.value"
            type="checkbox"
            class="bb-switch"
            role="switch"
            data-cy="dock-label-switch"
            aria-labelledby="settings-dock-label-label"
            aria-describedby="settings-dock-label-help"
            @change="dockLabelSwitch"
          />
        </div>
        <p class="dock-label-status" role="status" data-cy="dock-label-status">
          {{ dockLabel.statusLine.value }}
        </p>
        <div v-if="dockLabel.label.value?.on" class="dock-label-choices">
          <input
            :value="dockLabel.typed.value"
            class="dock-label-name"
            type="text"
            :maxlength="DOCK_LABEL_MAX"
            :placeholder="dockLabel.label.value.defaults.name"
            spellcheck="false"
            autocomplete="off"
            data-cy="dock-label-name"
            aria-labelledby="settings-dock-label-label"
            @input="typeDockLabel"
            @change="dockLabel.saveName()"
            @keydown.enter="dockLabel.saveName()"
          />
          <div
            class="dock-label-swatches"
            role="radiogroup"
            aria-labelledby="settings-dock-label-label"
            data-cy="dock-label-colours"
          >
            <button
              v-for="colour in DOCK_LABEL_COLOURS"
              :key="colour.id"
              type="button"
              role="radio"
              class="dock-label-swatch"
              :data-colour="colour.id"
              :data-cy="`dock-label-colour-${colour.id}`"
              :aria-label="colour.name"
              :aria-checked="dockLabel.label.value.colour === colour.id"
              :tabindex="dockLabel.label.value.colour === colour.id ? 0 : -1"
              :style="{ backgroundColor: colour.hex }"
              @click="dockLabel.choose(colour.id)"
              @keydown="dockLabelKey($event, colour.id)"
            />
          </div>
        </div>
      </section>
      <section class="setting-card" data-cy="debug-mode">
        <span class="setting-icon" aria-hidden="true">
          <svg class="icon"><use href="#i-terminal" /></svg>
        </span>
        <div class="bb-setting-copy">
          <h2 id="settings-debug-label">Debug mode</h2>
          <p id="settings-debug-help">Detailed logging. Errors are always logged.</p>
          <template v-if="logging.state.value">
            <p class="log-path" data-cy="log-path">Log file: {{ logging.state.value.path }}</p>
            <p v-if="logging.state.value.servicePath" class="log-path" data-cy="log-service-path">
              Plugin service log: {{ logging.state.value.servicePath }}
            </p>
          </template>
          <LoadingCards v-else-if="!logging.error.value" :count="1" />
          <p v-if="logging.error.value" role="status" data-cy="log-error">
            {{ logging.error.value }}
          </p>
          <button
            v-if="logging.error.value && !logging.state.value"
            type="button"
            data-cy="log-retry"
            @click="logging.load"
          >
            Try again
          </button>
        </div>
        <input
          type="checkbox"
          class="bb-switch"
          role="switch"
          :checked="logging.state.value?.debug ?? false"
          :disabled="!logging.state.value || logging.saving.value"
          data-cy="debug-mode-switch"
          aria-labelledby="settings-debug-label"
          aria-describedby="settings-debug-help"
          @change="logging.save"
        />
      </section>
    </div>
  </section>
</template>

<style scoped>
.settings-surface {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  color: var(--text);
  background-color: var(--conversation-bg-color, var(--chat-bg));
  background-image: var(--conversation-bg-image, var(--paper-wash));
  background-position: var(--conversation-bg-position, 0% 0%);
  background-repeat: var(--conversation-bg-repeat, repeat);
  background-size: var(--conversation-bg-size, auto);
  image-rendering: var(--conversation-bg-rendering, auto);
}
.settings-heading {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-8);
  padding: var(--space-12) var(--space-24) var(--space-10);
}
.settings-heading h1 {
  margin: 0;
  font-size: var(--type-display);
  font-weight: var(--fw-bold);
}
.settings-icon,
.setting-icon,
.general-panel :deep(.setting-icon) {
  display: grid;
  flex: none;
  place-items: center;
  width: var(--space-28);
  height: var(--space-28);
  border: var(--border-width) solid var(--accent-border-weak);
  border-radius: var(--radius-card);
  background: var(--accent-fill);
  color: var(--accent);
}
.settings-icon .icon,
.setting-icon .icon,
.general-panel :deep(.setting-icon .icon) {
  width: var(--icon-display);
  height: var(--icon-display);
}
.settings-tabs {
  display: flex;
  flex-wrap: wrap;
  flex: none;
  gap: var(--space-12);
  margin: 0 var(--space-24);
  border-bottom: var(--border-width) solid var(--line);
}
.settings-tabs button {
  min-height: 40px;
  margin-bottom: calc(-1 * var(--border-width));
  padding: 0 var(--space-3);
  border: 0;
  border-bottom: var(--border-accent-width) solid transparent;
  background: transparent;
  color: var(--muted);
  font: inherit;
  cursor: pointer;
}
.settings-tabs button[aria-selected='true'] {
  border-color: var(--accent);
  color: var(--accent-text);
}
.settings-tabs button:focus-visible {
  outline: var(--border-accent-width) solid var(--accent);
  outline-offset: var(--space-1);
}
.settings-content {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.settings-simple {
  overflow-y: auto;
  padding: var(--space-12) var(--space-24);
}
.general-panel {
  gap: var(--space-8);
}
.setting-card {
  display: flex;
  align-items: center;
  gap: var(--space-8);
  padding: var(--space-10);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-card);
  background: var(--panel);
  box-shadow: var(--shadow-card);
}
.log-path {
  overflow-wrap: anywhere;
  user-select: text;
}
.dock-label-card {
  flex-direction: column;
  align-items: stretch;
}
.dock-label-head {
  display: flex;
  align-items: center;
  gap: var(--space-8);
}
.dock-label-status {
  margin: 0;
  padding-left: calc(var(--space-28) + var(--space-8));
  color: var(--muted);
  font-size: var(--type-small);
}
.dock-label-status:empty {
  display: none;
}
.dock-label-choices {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-8);
  padding-left: calc(var(--space-28) + var(--space-8));
}
.dock-label-name {
  width: 11ch;
  min-height: 32px;
  padding: 0 var(--space-6);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-card);
  background: var(--panel-2);
  color: var(--text);
  font: inherit;
  font-weight: var(--fw-semibold);
  letter-spacing: 0.06em;
}
.dock-label-name:focus-visible {
  outline: var(--focus-ring-width) solid var(--focus-ring-color);
  outline-offset: var(--focus-ring-offset);
}
.dock-label-swatches {
  display: flex;
  gap: var(--space-4);
}
.dock-label-swatch {
  width: 24px;
  height: 24px;
  padding: 0;
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-pill);
  cursor: pointer;
}
.dock-label-swatch[aria-checked='true'] {
  border-color: var(--text);
  box-shadow: inset 0 0 0 var(--space-1) var(--panel);
}
.dock-label-swatch:focus-visible {
  outline: var(--focus-ring-width) solid var(--focus-ring-color);
  outline-offset: var(--focus-ring-offset);
}
.settings-content :deep(.providers-surface),
.settings-content :deep(.tools-surface) {
  background: transparent;
}
.settings-content :deep(.providers-surface .page),
.settings-content :deep(.tools-surface .page) {
  padding-top: var(--space-12);
}
.settings-content :deep(.providers-surface .page-head) {
  padding-left: 0;
  min-height: 0;
}
</style>
