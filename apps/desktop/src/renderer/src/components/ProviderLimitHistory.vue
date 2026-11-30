<script setup lang="ts">
defineProps<{ history?: string | null }>()
</script>

<template>
  <p v-if="history" class="provider-history" data-cy="provider-limit-history">
    {{ history }}
  </p>
</template>

<style scoped>
.provider-history {
  min-width: 0;
  margin: 0;
  color: var(--text-soft);
  font-size: var(--type-small);
  overflow-wrap: anywhere;
}
</style>
