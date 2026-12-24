<script setup lang="ts">
import type { MoveOrigin } from '../../../shared/move-contracts'

defineProps<{
  origin: MoveOrigin
  canOpen?: (sessionId: string) => boolean
}>()
const emit = defineEmits<{ openConversation: [sessionId: string] }>()
</script>

<template>
  <span v-if="canOpen?.(origin.sessionId) === false">Moved from {{ origin.name }}.</span>
  <button v-else type="button" @click="emit('openConversation', origin.sessionId)">
    Moved from {{ origin.name }}.
  </button>
</template>
