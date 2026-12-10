<script setup lang="ts">
import { onMounted, ref, useId, useTemplateRef } from 'vue'
import { usePause } from '../composables/usePause'

const { paused, read, act } = usePause()
onMounted(read)

const menuId = `pause-menu-${useId()}`
const menu = useTemplateRef<HTMLElement>('menu')
/** Emergency stop acts on its second press. */
const armed = ref(false)

function choose(what: 'stopTurns' | 'endProcesses'): void {
  if (what === 'endProcesses' && !armed.value) {
    armed.value = true
    return
  }
  menu.value?.hidePopover()
  void act(what)
}

function toggled(event: Event): void {
  if ((event as ToggleEvent).newState === 'closed') armed.value = false
}
</script>

<template>
  <div class="pause-controls">
    <button
      type="button"
      class="pause"
      :class="{ on: paused }"
      :aria-pressed="paused"
      data-cy="pause"
      @click="act(paused ? 'resume' : 'pause')"
    >
      {{ paused ? 'Paused' : 'Pause' }}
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
      @click="choose('stopTurns')"
    >
      <strong>Stop now</strong><span>Interrupts every running turn.</span>
    </button>
    <button
      type="button"
      role="menuitem"
      class="bb-menu-item danger"
      data-cy="emergency-stop"
      @click="choose('endProcesses')"
    >
      <strong>Emergency stop</strong>
      <span>{{ armed ? 'Press again to confirm.' : 'Ends every provider process.' }}</span>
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
