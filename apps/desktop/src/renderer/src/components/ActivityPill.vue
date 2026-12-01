<script setup lang="ts">
import { computed } from 'vue'
import { activityWords, type ActivityLine } from '../lib/agent-state'

// Both surfaces draw the current activity supplied by the conversation.
const props = defineProps<{ line: ActivityLine | null; shelf?: boolean }>()
const text = computed(() => activityWords(props.line))
</script>

<template>
  <component
    :is="props.shelf ? 'span' : 'p'"
    v-if="props.line"
    :class="props.shelf ? 'shelf' : ['activity', props.line.tone]"
    :data-cy="props.shelf ? undefined : 'activity-pill'"
    :data-doing="props.shelf ? undefined : props.line.doing"
  >
    <span class="dot"></span>
    <span
      class="label"
      :data-cy="props.shelf ? 'shelf-activity' : undefined"
      :data-doing="props.shelf ? props.line.doing : undefined"
      :data-tone="props.shelf ? props.line.tone : undefined"
      :title="props.shelf ? text : undefined"
      >{{ text }}</span
    >
  </component>
</template>

<style scoped>
.activity {
  display: flex;
  max-width: var(--measure-composer);
  align-items: center;
  margin: 0 auto;
  padding: var(--space-2) var(--space-9) 0;
  color: var(--accent-text-soft);
  font-size: var(--type-caption);
  gap: var(--space-3);
  letter-spacing: var(--tracking-label);
  text-transform: uppercase;
}

.activity.waiting {
  color: var(--waiting-text-label);
}

.dot {
  width: 5px;
  height: 5px;
  border-radius: var(--radius-pill);
}

.activity .dot {
  animation: pulse 1.4s ease-in-out infinite;
  background: var(--accent);
  box-shadow: var(--accent-glow);
}

.activity.waiting .dot {
  background: var(--waiting);
  box-shadow: var(--waiting-glow);
}

.shelf {
  display: contents;
}

.shelf .dot {
  flex: 0 0 auto;
  background: var(--muted);
}

.shelf .label {
  overflow: hidden;
  min-width: 0;
  color: var(--text-soft);
  text-overflow: ellipsis;
}

@keyframes pulse {
  0%,
  100% {
    opacity: 1;
  }

  50% {
    opacity: 0.35;
  }
}
</style>
