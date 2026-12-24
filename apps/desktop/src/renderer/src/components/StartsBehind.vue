<script setup lang="ts">
import type { StartBehind } from '../lib/new-conversation-props'
import { useProviderConnections } from '../composables/useProviderConnections'

defineProps<{ starts: readonly StartBehind[] }>()
defineEmits<{ cancel: [key: string] }>()

const connections = useProviderConnections()
const nameOf = (id: string | undefined): string | undefined =>
  connections.value.find((one) => one.id === id)?.name
</script>

<template>
  <p v-for="one in starts" :key="one.key" class="start-behind" role="status" data-cy="start-behind">
    <span class="bb-spinner" aria-hidden="true"></span>
    <span class="where">{{
      nameOf(one.connectionId) ? `Starting on ${nameOf(one.connectionId)}…` : 'Starting…'
    }}</span>
    <button
      type="button"
      class="bb-button"
      data-cy="cancel-start-behind"
      @click="$emit('cancel', one.key)"
    >
      Cancel
    </button>
  </p>
</template>

<style scoped>
.start-behind {
  display: flex;
  align-items: center;
  margin: var(--space-4) 0 0;
  color: var(--text-soft);
  font-size: var(--type-caption);
  gap: var(--space-5);
}

.where {
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>
