<script setup lang="ts">
/** When a card a person answers was asked, at the right of its head line; the whole date on hover. */
defineProps<{ at: string | null; title?: string | null }>()
</script>

<template>
  <span v-if="at" class="time" :title="title ?? undefined">{{ at }}</span>
</template>

<style scoped>
.time {
  margin-left: auto;
  color: var(--faint);
  font: var(--type-caption) / 1 var(--font-mono);
}
</style>
