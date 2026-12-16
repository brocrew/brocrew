<script setup lang="ts">
import type { ProviderProgramStanding } from '../../../shared/runtime-ipc'
import { A_STANDING_IN_A_WORD, A_STANDING_WARNS } from '../../../shared/runtime-ipc'

/** A provider program's standing in a word, as its card band and its Version fold both show it. */
const props = defineProps<{
  standing: ProviderProgramStanding
}>()
</script>

<template>
  <span
    class="bb-chip bb-chip--pill"
    :class="A_STANDING_WARNS[props.standing] ? 'bb-chip--waiting' : 'bb-chip--success'"
  >
    {{ A_STANDING_IN_A_WORD[props.standing] }}
  </span>
</template>
