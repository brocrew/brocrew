<script setup lang="ts">
import { usePause } from '../composables/usePause'

const { paused, failed, act } = usePause()
</script>

<template>
  <div v-if="paused || failed" class="paused-strip" role="status" data-cy="paused-strip">
    <span v-if="failed">{{ failed }}</span>
    <span v-else>Paused. Nothing new starts.</span>
    <button v-if="paused" type="button" data-cy="resume" @click="act('resume')">Resume</button>
  </div>
</template>

<style scoped>
.paused-strip {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: var(--space-5);
  padding: var(--space-3) var(--space-7);
  border-bottom: var(--border-width) solid var(--waiting);
  background: color-mix(in srgb, var(--waiting) 12%, var(--bg));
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
