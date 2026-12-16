<script setup lang="ts">
/** A connection's status in a word, as its list row and its open detail both show it. */
const props = defineProps<{
  /** The status word; `Ready` is drawn as ready. */
  status: string
}>()
</script>

<template>
  <span class="standing" :class="{ ready: props.status === 'Ready' }">{{ props.status }}</span>
</template>

<style scoped>
.standing {
  flex: none;
  padding: var(--space-1) var(--space-3);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-pill);
  color: var(--muted);
  font-size: var(--type-caption);
  white-space: nowrap;
}
.standing.ready {
  color: var(--success-text);
  border-color: var(--success-border);
  background: var(--success-bg);
}
</style>
