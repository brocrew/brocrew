<script setup lang="ts" generic="Id extends string | number">
import { moveHorizontalTab } from '../lib/tab-stops'

interface StripTab<Id> {
  readonly id: Id
  readonly label: string
  readonly icon?: string
  readonly hint?: string
  /** What a person hears, where that is more than the label. */
  readonly name?: string
  /** Drawn in the waiting colour: something here did not go the ordinary way. */
  readonly amiss?: boolean
}

/** The app's one row of tabs: one stop for the Tab key, then the arrow keys, Home and End. */
const props = defineProps<{
  tabs: readonly StripTab<Id>[]
  /** What the row as a whole is called, read aloud. */
  label: string
  tabId: (id: Id) => string
  panelId: (id: Id) => string
  /** Each tab's hook, before its id. */
  cy: string
  modelValue: Id
}>()
// Every press is told, also one on the tab already shown: a caller may have something over it.
const emit = defineEmits<{ 'update:modelValue': [id: Id] }>()
</script>

<template>
  <div class="tab-strip" role="tablist" :aria-label="props.label">
    <button
      v-for="(tab, at) in props.tabs"
      :id="props.tabId(tab.id)"
      :key="tab.id"
      type="button"
      role="tab"
      :class="{ amiss: tab.amiss }"
      :aria-selected="tab.id === props.modelValue"
      :aria-controls="props.panelId(tab.id)"
      :aria-label="tab.name"
      :title="tab.hint"
      :data-active="tab.id === props.modelValue"
      :tabindex="tab.id === props.modelValue ? 0 : -1"
      :data-cy="`${props.cy}${tab.id}`"
      @click="emit('update:modelValue', tab.id)"
      @keydown="moveHorizontalTab($event, at)"
    >
      <svg v-if="tab.icon" class="icon" aria-hidden="true"><use :href="tab.icon" /></svg>
      <span class="tab-label">{{ tab.label }}</span>
      <!-- A caller's own count or mark for this tab, a word apart for a person who hears it. -->
      {{ ' ' }}
      <slot :tab="tab" />
    </button>
  </div>
</template>

<style scoped>
.tab-strip {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  column-gap: var(--space-1);
  border-bottom: var(--border-width) solid var(--line);
}
button {
  position: relative;
  display: inline-flex;
  max-width: 100%;
  min-height: var(--tab-h);
  align-items: center;
  gap: var(--space-3);
  padding: 0 var(--space-3);
  border: 0;
  border-bottom: var(--border-accent-width) solid transparent;
  border-radius: 0 0 var(--radius-md) var(--radius-md);
  background: none;
  color: var(--muted);
  cursor: pointer;
  font: inherit;
  font-size: var(--type-small);
  font-weight: var(--fw-semibold);
}
.icon {
  width: var(--icon-sm);
  height: var(--icon-sm);
  flex: none;
}
.tab-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
button:hover {
  color: var(--text-soft);
}
button[aria-selected='true'] {
  border-bottom-color: var(--accent);
  color: var(--accent-text);
  font-weight: var(--fw-bold);
}
button.amiss {
  color: var(--waiting);
}
</style>
