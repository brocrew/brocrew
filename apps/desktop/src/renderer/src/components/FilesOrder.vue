<script setup lang="ts">
/** The order of the files, one for every list of them. */
import { usePersonDocuments, FILE_ORDERS } from '../composables/usePersonDocuments'

const files = usePersonDocuments()
</script>

<template>
  <label v-if="files" class="files-order">
    Sort
    <select v-model="files.order.value" data-cy="files-order">
      <option v-for="(words, order) in FILE_ORDERS" :key="order" :value="order">{{ words }}</option>
    </select>
  </label>
</template>

<style scoped>
.files-order {
  display: inline-flex;
  align-items: center;
  color: var(--muted);
  font-size: var(--type-caption);
  font-weight: var(--fw-normal);
  gap: var(--space-2);
}
select {
  padding: var(--space-1) var(--space-3);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
</style>
