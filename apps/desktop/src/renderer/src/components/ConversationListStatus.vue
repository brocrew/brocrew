<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  loading: boolean
  error: string | null
  collapsed?: boolean
}>()
const words = computed(() =>
  props.error ? `Could not read the conversations: ${props.error}` : 'Loading conversations…',
)
</script>

<template>
  <p
    v-if="error || loading"
    class="rail-empty"
    :class="{ err: !!error }"
    :role="error ? undefined : 'status'"
    :data-cy="error ? 'conversations-error' : 'conversations-loading'"
    :title="collapsed ? words : undefined"
  >
    {{ words }}
  </p>
</template>

<style scoped>
.rail-empty {
  margin: var(--space-2) 0 0;
  padding: 0 var(--space-4);
  color: var(--faint);
  font-size: var(--type-caption);
  line-height: var(--leading-snug);
}

.rail-empty.err {
  color: var(--danger);
}
</style>
