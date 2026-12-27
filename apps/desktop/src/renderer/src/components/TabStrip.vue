<script lang="ts">
export interface StripTab<Id extends string | number> {
  readonly id: Id
  readonly label: string
}
</script>

<script setup lang="ts" generic="Id extends string | number">
import { tabDestination } from '../lib/tab-destination'

/** The app's one row of tabs: one stop for the Tab key, then the arrow keys, Home and End. */
const props = defineProps<{
  tabs: readonly StripTab<Id>[]
  /** What the row as a whole is called, read aloud. */
  label: string
  tabId: (id: Id) => string
  panelId: (id: Id) => string
  /** Each tab's hook, before its id. */
  cy: string
}>()
const chosen = defineModel<Id>({ required: true })

const UP_AND_DOWN: Readonly<Record<string, string>> = {
  ArrowUp: 'ArrowLeft',
  ArrowDown: 'ArrowRight',
}

function steer(event: KeyboardEvent, at: number): void {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const to = tabDestination(UP_AND_DOWN[event.key] ?? event.key, at, props.tabs.length)
  const next = to === null ? undefined : props.tabs[to]
  if (to === null || !next) return
  event.preventDefault()
  const strip = (event.currentTarget as HTMLElement).parentElement
  chosen.value = next.id
  strip?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus()
}
</script>

<template>
  <div class="tab-strip" role="tablist" :aria-label="props.label">
    <button
      v-for="(tab, at) in props.tabs"
      :id="props.tabId(tab.id)"
      :key="tab.id"
      type="button"
      role="tab"
      :aria-selected="tab.id === chosen"
      :aria-controls="props.panelId(tab.id)"
      :tabindex="tab.id === chosen ? 0 : -1"
      :data-cy="`${props.cy}${tab.id}`"
      @click="chosen = tab.id"
      @keydown="steer($event, at)"
    >
      {{ tab.label }}
    </button>
  </div>
</template>

<style scoped>
.tab-strip {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  column-gap: var(--space-8);
  border-bottom: var(--border-width) solid var(--line);
}
button {
  min-height: var(--tab-h);
  margin-bottom: calc(-1 * var(--border-width));
  padding: 0 var(--space-2);
  border: 0;
  border-bottom: var(--border-accent-width) solid transparent;
  background: none;
  color: var(--muted);
  cursor: pointer;
  font: inherit;
  font-size: var(--type-small);
  font-weight: var(--fw-semibold);
  white-space: nowrap;
}
button:hover {
  color: var(--text-soft);
}
button[aria-selected='true'] {
  border-bottom-color: var(--accent);
  color: var(--accent-text);
}
</style>
