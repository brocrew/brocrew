<script setup lang="ts">
import type { Provider } from '../../../shared/runtime-ipc'
import KeptRules from './KeptRules.vue'
import OverlayHost from './OverlayHost.vue'
import SheetShell from './SheetShell.vue'
import ServerCheckButton from './ServerCheckButton.vue'

/** What belongs to a provider rather than a connection, over the page. */
const props = defineProps<{ provider: Provider; name: string }>()
const emit = defineEmits<{ close: []; check: [] }>()
</script>

<template>
  <OverlayHost :label="`${props.name} details`" @close="emit('close')">
    <SheetShell glyph="i" data-cy="provider-details-sheet" @close="emit('close')">
      <template #header
        ><strong>{{ props.name }}</strong
        ><small>Provider details</small></template
      >
      <template #body>
        <slot />
        <KeptRules :providers="[props.provider]" />
      </template>
      <template #actions>
        <ServerCheckButton class="bb-button" :checking="false" @check="emit('check')" />
        <button type="button" class="bb-button" @click="emit('close')">Close</button>
      </template>
    </SheetShell>
  </OverlayHost>
</template>
