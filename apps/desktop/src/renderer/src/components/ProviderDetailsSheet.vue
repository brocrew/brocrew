<script setup lang="ts">
import type { ProviderConnection } from '@brobot2/shared'
import type { Provider } from '../../../shared/runtime-ipc'
import CheckAgainButton from './CheckAgainButton.vue'
import KeptRules from './KeptRules.vue'
import TitledSheet from './TitledSheet.vue'

/** What belongs to a provider rather than a connection, over the page. */
const props = defineProps<{
  provider: Provider
  name: string
  /** Its connections on servers. */
  servers: readonly ProviderConnection[]
}>()
const emit = defineEmits<{ close: []; check: [] }>()
</script>

<template>
  <TitledSheet
    glyph="i"
    :title="props.name"
    subtitle="Provider details"
    :label="`${props.name} details`"
    data-cy="provider-details-sheet"
    @close="emit('close')"
  >
    <slot />
    <KeptRules :providers="[props.provider]" :servers="props.servers" />
    <template #actions>
      <CheckAgainButton class="bb-button" :checking="false" @check="emit('check')" />
      <button type="button" class="bb-button" @click="emit('close')">Close</button>
    </template>
  </TitledSheet>
</template>
