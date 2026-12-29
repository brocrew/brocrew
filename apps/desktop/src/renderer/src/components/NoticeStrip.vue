<script setup lang="ts">
/** The line under the title bar, over every page: what stands in the way, and one thing to do. */
defineProps<{ words: string; action?: string; actionCy?: string }>()
defineEmits<{ act: [] }>()
</script>

<template>
  <div class="notice-strip" role="status">
    <span>{{ words }}</span>
    <button v-if="action" type="button" :data-cy="actionCy" @click="$emit('act')">
      {{ action }}
    </button>
  </div>
</template>

<style scoped>
.notice-strip {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: var(--space-5);
  padding: var(--space-3) var(--space-7);
  border-bottom: var(--border-width) solid var(--waiting);
  background: var(--waiting-bg);
  color: var(--text);
  font-size: var(--type-small);
}

button {
  height: 24px;
  padding: 0 var(--space-4);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-sm);
  background: var(--panel);
  color: inherit;
  font: inherit;
}

button:hover {
  background: var(--wash-4);
}
</style>
