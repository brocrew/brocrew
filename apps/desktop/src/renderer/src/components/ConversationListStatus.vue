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
    class="conversation-list-status"
    :class="{ err: !!error }"
    :role="error ? undefined : 'status'"
    :data-cy="error ? 'conversations-error' : 'conversations-loading'"
    :title="collapsed ? words : undefined"
  >
    {{ words }}
  </p>
</template>

<style scoped>
.conversation-list-status.err {
  color: var(--danger);
}
</style>
