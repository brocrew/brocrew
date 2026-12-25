<script setup lang="ts">
import { onMounted, ref, useId, useTemplateRef } from 'vue'
import { usePause } from '../composables/usePause'

const { paused, stopping, read, act } = usePause()
onMounted(read)

const menuId = `pause-menu-${useId()}`
const menu = useTemplateRef<HTMLElement>('menu')
type Stop = 'pause' | 'stopTurns' | 'endProcesses'
/** Each stop acts on its second press; this is the one waiting for it. */
const armed = ref<Stop | null>(null)

function press(what: Stop): void {
  if (armed.value !== what) {
    armed.value = what
    return
  }
  armed.value = null
  menu.value?.hidePopover()
  void act(what)
}

/** What a stop says: its own words, or that it waits for the second press. */
function says(what: Stop, words: string): string {
  return armed.value === what ? 'Press again to confirm.' : words
}

function toggled(event: Event): void {
  if ((event as ToggleEvent).newState === 'closed') armed.value = null
}
</script>

<template>
  <div class="pause-controls">
    <button
      type="button"
      class="pause"
      :class="{ on: paused }"
      :aria-pressed="paused"
      :disabled="stopping > 0"
      data-cy="pause"
      @click="paused ? act('resume') : press('pause')"
      @blur="armed = null"
    >
      {{ stopping ? 'Stopping…' : paused ? 'Paused' : says('pause', 'Pause') }}
    </button>
    <button
      type="button"
      class="more"
      :popovertarget="menuId"
      aria-haspopup="menu"
      aria-label="More stops"
      data-cy="pause-more"
    >
      <svg class="icon" aria-hidden="true"><use href="#i-chevron" /></svg>
    </button>
  </div>
  <div
    :id="menuId"
    ref="menu"
    class="bb-menu pause-menu"
    popover="auto"
    role="menu"
    aria-label="Stops"
    @toggle="toggled"
  >
    <button
      type="button"
      role="menuitem"
      class="bb-menu-item"
      data-cy="stop-now"
      @click="press('stopTurns')"
    >
      <strong>Stop now</strong>
      <span>{{
        says('stopTurns', 'Stops every agent, also those waiting for a usage limit.')
      }}</span>
    </button>
    <button
      type="button"
      role="menuitem"
      class="bb-menu-item danger"
      data-cy="emergency-stop"
      @click="press('endProcesses')"
    >
      <strong>Emergency stop</strong>
      <span>{{ says('endProcesses', 'The same, and ends their programs and commands.') }}</span>
    </button>
  </div>
</template>

<style scoped>
.pause-controls {
  display: flex;
  flex: none;
  align-items: center;
  margin-left: var(--space-4);
  color: var(--titlebar-ink, var(--chrome-text));
  font: var(--fw-medium) var(--type-caption) / 1 var(--font-sans);
  -webkit-app-region: no-drag;
}

.pause,
.more {
  height: 22px;
  border: var(--border-width) solid var(--line-strong);
  background: transparent;
  color: inherit;
  font: inherit;
}

.pause {
  padding: 0 var(--space-4);
  border-radius: var(--radius-sm) 0 0 var(--radius-sm);
}

.pause.on {
  border-color: var(--titlebar-waiting, var(--waiting));
  color: var(--titlebar-waiting, var(--waiting));
}

.more {
  display: grid;
  width: 22px;
  padding: 0;
  border-left: 0;
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
  place-items: center;
}

.more .icon {
  width: var(--icon-sm);
  height: var(--icon-sm);
  transform: rotate(90deg);
}

.pause:hover,
.more:hover {
  background: var(--wash-4);
}

/* Top right, under the title bar, as the usage panel opens. */
.pause-menu {
  position: fixed;
  width: 240px;
  margin: 0;
  color: var(--text);
  inset: var(--titlebar-h) var(--space-4) auto auto;
  -webkit-app-region: no-drag;
}

.pause-menu:popover-open {
  display: flex;
  flex-direction: column;
}

.pause-menu .bb-menu-item {
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-1);
  font-size: var(--type-small);
}

.pause-menu span {
  color: var(--muted);
  font-size: var(--type-caption);
}

.pause-menu .danger strong {
  color: var(--danger);
}
</style>
