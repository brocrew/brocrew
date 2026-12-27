<script setup lang="ts">
defineProps<{ counts: { active: number; open: number; closed: number } }>()
</script>
<template>
  <p class="bb-caption counts">
    <strong>This conversation’s tasks</strong>
    <span data-cy="card-task-counts"
      >{{ counts.active }} active · {{ counts.open }} open · {{ counts.closed }} closed</span
    >
  </p>
</template>
<style scoped>
.counts {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
  color: var(--muted);
}
</style>
