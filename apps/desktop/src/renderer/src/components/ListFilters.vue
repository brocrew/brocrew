<!-- The row of filters over a list dialog's results: each one's word and how many it holds. -->
<script setup lang="ts" generic="K extends string">
defineProps<{
  label: string
  options: readonly { key: K; label: string }[]
  /** How many each holds; absent until they are counted. */
  counts?: Readonly<Record<K, number>> | null
  cy: string
}>()
const chosen = defineModel<K>({ required: true })
</script>

<template>
  <div class="list-filters" role="group" :aria-label="label">
    <button
      v-for="one in options"
      :key="one.key"
      type="button"
      class="list-filter"
      :aria-pressed="chosen === one.key"
      :data-cy="`${cy}-${one.key}`"
      @click="chosen = one.key"
    >
      {{ one.label }}
      <span v-if="counts" class="list-filter-count">{{ counts[one.key] }}</span>
    </button>
  </div>
</template>

<style scoped>
.list-filters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.list-filter {
  display: inline-flex;
  align-items: center;
  padding: var(--space-1) var(--space-4);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-soft);
  cursor: pointer;
  font-size: var(--type-small);
  gap: var(--space-2);
}

.list-filter[aria-pressed='true'] {
  border-color: var(--accent);
  background: var(--accent-mix-10);
  color: var(--accent-text);
}

.list-filter-count {
  color: var(--muted);
}
</style>
