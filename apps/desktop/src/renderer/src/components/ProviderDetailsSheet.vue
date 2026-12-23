<script setup lang="ts">
import { computed } from 'vue'
import { onAServer } from '@brobot2/shared'
import { useProviderConnections } from '../composables/useProviderConnections'
import type { Provider } from '../../../shared/runtime-ipc'
import KeptRules from './KeptRules.vue'
import TitledSheet from './TitledSheet.vue'

/** What belongs to a provider rather than a connection, over the page. */
const props = defineProps<{ provider: Provider; name: string }>()
const emit = defineEmits<{ close: []; check: [] }>()

const connections = useProviderConnections()
const servers = computed(() =>
  connections.value.filter(
    (one) => one.enabled && one.provider === props.provider && onAServer(one),
  ),
)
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
    <KeptRules :providers="[props.provider]" :servers="servers" />
    <template #actions>
      <button type="button" class="bb-button" @click="emit('check')">Check again</button>
      <button type="button" class="bb-button" @click="emit('close')">Close</button>
    </template>
  </TitledSheet>
</template>
