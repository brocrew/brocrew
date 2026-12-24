<script setup lang="ts">
import type { MoveOrigin } from '../../../shared/move-contracts'

defineProps<{
  origin: MoveOrigin
  canOpen?: (sessionId: string) => boolean
  open: (sessionId: string) => void
}>()
</script>

<template>
  <span v-if="canOpen?.(origin.sessionId) === false">Moved from {{ origin.name }}.</span>
  <button v-else type="button" @click="open(origin.sessionId)">
    Moved from {{ origin.name }}.
  </button>
</template>
