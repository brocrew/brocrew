<script setup lang="ts">
import { useTemplateRef } from 'vue'

/**
 * Who hears or who speaks on this computer, as a menu over the control that opens it. The choice
 * holds for the whole computer. A plugin says itself what happens to what it is given, and a person
 * reads that here before choosing it. The slot stands in while there is nothing to choose.
 */
defineProps<{
  /** What opens it names it as its popover target, and has the anchor `--id`. */
  id: string
  heading: string
  choices: readonly { id: string | null; name: string; note: string }[]
  /** Undefined until something is chosen; null is the computer's own way. */
  inUse: string | null | undefined
  cy: string
}>()
const emit = defineEmits<{ look: []; choose: [plugin: string | null] }>()

const menu = useTemplateRef<HTMLElement>('menu')
function toggled(event: Event): void {
  if ((event as ToggleEvent).newState === 'open') emit('look')
}
function choose(id: string | null): void {
  menu.value?.hidePopover()
  emit('choose', id)
}
defineExpose({
  open: () => menu.value?.showPopover(),
  close: () => menu.value?.hidePopover(),
})
</script>

<template>
  <div
    :id="id"
    ref="menu"
    class="bb-menu menu"
    popover="auto"
    role="dialog"
    :aria-label="heading"
    :style="{ positionAnchor: `--${id}` }"
    :data-cy="`${cy}-menu`"
    @toggle="toggled"
  >
    <p class="heading">{{ heading }}</p>
    <button
      v-for="one in choices"
      :key="one.id ?? ''"
      type="button"
      class="bb-menu-item"
      :aria-pressed="one.id === inUse"
      :data-cy="`${cy}-choose-${one.id ?? 'own'}`"
      @click="choose(one.id)"
    >
      <svg class="icon" aria-hidden="true">
        <use v-if="one.id === inUse" href="#i-check" />
      </svg>
      <span
        ><strong>{{ one.name }}</strong
        ><small>{{ one.note }}</small></span
      >
    </button>
    <slot />
  </div>
</template>

<style scoped>
.menu {
  position: fixed;
  width: 340px;
  max-height: calc(100% - var(--titlebar-h) - 2 * var(--space-3));
  margin: var(--space-3) 0;
  inset: var(--titlebar-h) auto auto;
  overflow-y: auto;
  color: var(--text);
  position-area: block-start span-inline-start;
  /* With an edge set above, it would hang from there instead of standing on what opens it. */
  align-self: end;
  position-try-fallbacks: flip-inline;
}
.heading,
.menu :slotted(p) {
  margin: 0;
  padding: var(--space-3) var(--space-4);
  font-size: var(--type-body);
}
.menu .heading {
  color: var(--muted);
  font-size: var(--type-small);
}
.menu :slotted(.bb-button) {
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
