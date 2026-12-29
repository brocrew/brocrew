<script setup lang="ts">
import { computed, useId, useTemplateRef } from 'vue'
import type { DictationState } from '../../../shared/dictation'
import { usePlaceNavigator } from '../composables/usePlaceNavigator'
import LoadingCards from './LoadingCards.vue'

/**
 * The microphone of a message box, and beside it who turns speech into text, once there are two to
 * choose from. The choice holds for the whole computer. A plugin says itself what happens to
 * recordings, and a person reads that here before choosing it.
 */
const props = defineProps<{
  state: DictationState
  /** Whether this computer has a way of its own. */
  own: boolean
  listening: boolean
  disabled: boolean
  /** A recording is made or on its way: it stays with the one it began with. */
  locked: boolean
  /** The assistant's: a round blue microphone, red while it listens. */
  round?: boolean
}>()
const emit = defineEmits<{ press: []; look: []; choose: [plugin: string | null] }>()

const THIS_MAC = { id: null, name: 'This Mac', note: 'Speech becomes text on this Mac.' }
const inUse = computed(() => props.state.chosen ?? (props.own ? THIS_MAC : null))
const plugins = computed(
  () => props.state.plugins ?? (props.state.chosen ? [props.state.chosen] : null),
)
const choices = computed(() => [...(props.own ? [THIS_MAC] : []), ...(plugins.value ?? [])])

const navigator = usePlaceNavigator()
const menuId = `dictation-${useId()}`
const menu = useTemplateRef<HTMLElement>('menu')
function toggled(event: Event): void {
  if ((event as ToggleEvent).newState === 'open') emit('look')
}
function choose(id: string | null): void {
  menu.value?.hidePopover()
  emit('choose', id)
}
defineExpose({ openMenu: () => menu.value?.showPopover() })
function openPlugins(): void {
  menu.value?.hidePopover()
  navigator?.openPlugins()
}
</script>

<template>
  <div class="dictation" :class="{ listening, round }">
    <!-- Until something is chosen there is nothing to record for: a press opens the menu. -->
    <button
      type="button"
      class="microphone"
      :disabled="disabled"
      :popovertarget="inUse || listening ? undefined : menuId"
      :aria-label="listening ? 'Stop recording' : 'Dictate'"
      :aria-pressed="listening"
      :title="inUse?.note ?? 'Dictate'"
      :style="{ anchorName: `--${menuId}` }"
      data-cy="voice-mic"
      @click="(inUse || listening) && emit('press')"
    >
      <svg class="icon" aria-hidden="true"><use href="#i-mic" /></svg>
    </button>
    <button
      v-if="inUse && choices.length > 1"
      type="button"
      class="who"
      :disabled="locked"
      :popovertarget="menuId"
      aria-haspopup="dialog"
      :aria-label="`Dictation: ${inUse.name}`"
      data-cy="dictation-who"
    >
      <span>{{ inUse.name }}</span>
      <svg class="icon" aria-hidden="true"><use href="#i-chevron" /></svg>
    </button>
    <div
      :id="menuId"
      ref="menu"
      class="bb-menu menu"
      popover="auto"
      role="dialog"
      aria-label="Dictation on this computer"
      :style="{ positionAnchor: `--${menuId}` }"
      data-cy="dictation-menu"
      @toggle="toggled"
    >
      <p class="heading">Dictation on this computer</p>
      <button
        v-for="one in choices"
        :key="one.id ?? ''"
        type="button"
        class="bb-menu-item"
        :aria-pressed="one.id === inUse?.id"
        :data-cy="`dictation-choose-${one.id ?? 'own'}`"
        @click="choose(one.id)"
      >
        <svg class="icon" aria-hidden="true">
          <use v-if="one.id === inUse?.id" href="#i-check" />
        </svg>
        <span
          ><strong>{{ one.name }}</strong
          ><small>{{ one.note }}</small></span
        >
      </button>
      <template v-if="choices.length === 0">
        <!-- Where the plugins never answer, their own page says why. -->
        <LoadingCards v-if="plugins === null" :count="1" />
        <p v-else>Needs a plugin that turns speech into text.</p>
        <button
          class="bb-button"
          type="button"
          data-cy="dictation-open-plugins"
          @click="openPlugins"
        >
          Open Plugins
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.dictation {
  display: inline-flex;
  height: var(--control-h);
  border-radius: var(--radius-md);
  box-shadow: inset 0 0 0 var(--border-width) var(--line);
}
.microphone,
.who {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}
.microphone {
  width: var(--control-icon);
  border-radius: inherit;
}
/* Listening: the microphone is the one lit control until the person stops it. */
.listening .microphone {
  background: var(--accent-solid-bg);
  color: var(--accent-ink);
}
.round {
  height: 40px;
  border-radius: var(--radius-pill);
  box-shadow: none;
}
.round .microphone {
  width: 40px;
  border-radius: var(--radius-pill);
  background: var(--assistant-rest);
  color: var(--assistant-sign);
  transition: background-color 0.2s ease-out;
}
.round.listening .microphone {
  background: var(--assistant-live);
}
.round .microphone .icon {
  width: 17px;
  height: 17px;
}
.who {
  max-width: 10rem;
  padding: 0 var(--space-4);
  border-left: var(--border-width) solid var(--line);
  gap: var(--space-3);
  font: inherit;
  font-size: var(--type-small);
}
.round .who {
  padding: 0 var(--space-2);
  border: 0;
}
.round .who span {
  display: none;
}
.who span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* Upwards, where the menu opens. */
.who .icon {
  width: 12px;
  height: 12px;
  transform: rotate(-90deg);
}
.microphone:disabled,
.who:disabled {
  opacity: 0.45;
  cursor: default;
}
.menu {
  position: fixed;
  width: 340px;
  max-height: calc(100% - var(--titlebar-h) - 2 * var(--space-3));
  margin: var(--space-3) 0;
  inset: var(--titlebar-h) auto auto;
  overflow-y: auto;
  color: var(--text);
  position-area: block-start span-inline-start;
  /* With an edge set above, it would hang from there instead of standing on the microphone. */
  align-self: end;
  position-try-fallbacks: flip-inline;
}
.menu p {
  margin: 0;
  padding: var(--space-3) var(--space-4);
  font-size: var(--type-body);
}
.menu .heading {
  color: var(--muted);
  font-size: var(--type-small);
}
.menu .bb-button {
  margin: var(--space-2) var(--space-4) var(--space-4);
}
.bb-menu-item {
  align-items: flex-start;
}
.bb-menu-item .icon {
  color: var(--accent);
}
.bb-menu-item strong,
.bb-menu-item small {
  display: block;
}
.bb-menu-item small {
  color: var(--muted);
  font-size: var(--type-small);
}
</style>
