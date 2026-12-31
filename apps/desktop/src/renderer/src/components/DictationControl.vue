<script setup lang="ts">
import { computed, useId, useTemplateRef } from 'vue'
import type { DictationState } from '../../../shared/dictation'
import { usePlaceNavigator } from '../composables/usePlaceNavigator'
import { whoHears } from '../composables/useSpeechChoice'
import LoadingCards from './LoadingCards.vue'
import SpeechMenu from './SpeechMenu.vue'

/**
 * The microphone of a message box, and beside it who turns speech into text, once there are two to
 * choose from.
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

const hears = computed(() => whoHears(props.state, props.own))
const inUse = computed(() => hears.value.inUse)
const plugins = computed(() => hears.value.plugins)
const choices = computed(() => hears.value.choices)

const navigator = usePlaceNavigator()
const menuId = `dictation-${useId()}`
const menu = useTemplateRef('menu')
defineExpose({ openMenu: () => menu.value?.open() })
function openPlugins(): void {
  menu.value?.close()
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
    <SpeechMenu
      :id="menuId"
      ref="menu"
      heading="Dictation on this computer"
      :choices="choices"
      :in-use="inUse?.id"
      cy="dictation"
      @look="emit('look')"
      @choose="(id) => emit('choose', id)"
    >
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
    </SpeechMenu>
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
</style>
