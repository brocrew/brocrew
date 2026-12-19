<script setup lang="ts">
import type { ForestCounts, ForestWindow } from '../../../shared/the-whole-forest'

/** The time filter of every graph of conversations: the Team page's and a conversation's. */
const props = defineProps<{
  window: ForestWindow
  /** How many conversations each window holds; `null` until a reading says. */
  counts: ForestCounts | null
}>()
const emit = defineEmits<{ choose: [window: ForestWindow] }>()

const CHOICES: readonly { id: ForestWindow; label: string }[] = [
  { id: 'active', label: 'Active now' },
  { id: 'hour', label: 'Past hour' },
  { id: 'day', label: 'Past 24 h' },
  { id: 'week', label: 'Past week' },
  { id: 'all', label: 'All' },
]
</script>

<template>
  <div class="forest-windows" role="group" aria-label="Conversation time window">
    <button
      v-for="choice in CHOICES"
      :key="choice.id"
      type="button"
      :class="{ on: props.window === choice.id }"
      :aria-pressed="props.window === choice.id"
      :data-cy="`forest-window-${choice.id}`"
      @click="emit('choose', choice.id)"
    >
      {{ choice.label }}<span v-if="props.counts">{{ props.counts[choice.id] }}</span>
    </button>
  </div>
</template>

<style scoped>
.forest-windows {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.forest-windows button {
  display: inline-flex;
  align-items: center;
  padding: var(--space-2) var(--space-4);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-pill);
  background: var(--panel);
  color: var(--muted);
  cursor: pointer;
  font: inherit;
  font-size: var(--type-caption);
  gap: var(--space-2);
  white-space: nowrap;
}
.forest-windows button.on {
  border-color: var(--accent);
  background: var(--wash-3);
  color: var(--accent-text);
}
.forest-windows button:hover {
  color: var(--text);
}
.forest-windows button span {
  font-family: var(--font-mono);
  font-size: var(--type-caption);
}
</style>
