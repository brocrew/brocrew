<!-- The second press of a change in the agent sheet, after its question: do it, or leave it. -->
<script setup lang="ts">
defineProps<{
  act: string
  tone?: 'primary' | 'danger'
  leave?: string
  busy: boolean
  /** The change can't be made now, but can still be left. */
  blocked?: boolean
  cy: string
}>()
defineEmits<{ confirm: []; cancel: [] }>()
</script>

<template>
  <button
    type="button"
    :class="tone"
    :disabled="busy || blocked"
    :data-cy="`${cy}-confirm`"
    @click="$emit('confirm')"
  >
    {{ act }}
  </button>
  <button type="button" :disabled="busy" :data-cy="`${cy}-cancel`" @click="$emit('cancel')">
    {{ leave ?? 'Cancel' }}
  </button>
</template>
