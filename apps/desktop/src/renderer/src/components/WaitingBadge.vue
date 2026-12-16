<script setup lang="ts">
import { computed } from 'vue'
import { PARTIAL_WAITING_COUNT } from '../lib/live-signal'

/** The Waiting on you count: nothing at none, an asterisk where the count was read in part. */
const props = defineProps<{ count: number; partial: boolean }>()
const shown = computed(() => {
  if (props.partial) return props.count > 0 ? `${String(props.count)}*` : '*'
  return props.count > 0 ? String(props.count) : ''
})
</script>

<template>
  <span
    v-if="shown"
    class="count badge"
    data-cy="waiting-badge"
    :title="props.partial ? PARTIAL_WAITING_COUNT : undefined"
  >
    {{ shown }}
  </span>
</template>

<style scoped src="./RailCount.css"></style>
