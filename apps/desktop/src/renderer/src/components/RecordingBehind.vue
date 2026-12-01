<script setup lang="ts">
import { computed } from 'vue'
import { describeDerived } from '../lib/derived-state'
import type { LibraryEntry } from '../../../shared/runtime-ipc'

const props = defineProps<{ derived: LibraryEntry['derived'] }>()
const says = computed(() => describeDerived(props.derived))
</script>

<template>
  <div class="behind" :data-derived="derived">
    <span v-if="derived === 'rebuilding'" class="spin" aria-hidden="true"></span>
    <span v-if="says" class="txt">{{ says }}</span>
    <slot />
  </div>
</template>

<style scoped>
.behind {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  margin: var(--space-3) 0 0;
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-xs);
  background: var(--waiting-bg);
  gap: var(--space-5);
}

.txt {
  min-width: 0;
  flex: 1;
  color: var(--waiting-text-label);
  font-size: var(--type-caption);
  line-height: var(--leading-normal);
}

/* A rebuild in flight is not a warning — it is the answer to one, already happening. */
.behind[data-derived='rebuilding'] {
  background: var(--wash-2);
}

.behind[data-derived='rebuilding'] .txt {
  color: var(--text-soft);
}

.spin {
  width: 11px;
  height: 11px;
  flex: 0 0 auto;
  border: 1.6px solid var(--line-strong); /* raw: glyph stroke, drawn at its own width */
  border-top-color: var(--muted);
  border-radius: var(--radius-pill);
  animation: recording-spin 0.8s linear infinite;
}

@keyframes recording-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
