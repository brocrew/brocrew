<script setup lang="ts">
import { useId } from 'vue'
import { foldersOf } from '../lib/storage-words'
import ListDialogShell from './ListDialogShell.vue'
import OverlayHost from './OverlayHost.vue'

/** Asks once before folders go to the Trash, naming those that may still be wanted. */
defineProps<{
  bin: string
  folders: number
  size: string
  warnings: readonly (readonly [string, readonly string[]])[]
}>()
const emit = defineEmits<{ confirm: []; close: [] }>()
const titleId = useId()
</script>

<template>
  <OverlayHost :label="`Move ${foldersOf(folders)} to the ${bin}?`" @close="emit('close')">
    <ListDialogShell :title-id="titleId" data-cy="trash-folders" @close="emit('close')">
      <template #title>Move {{ foldersOf(folders) }} to the {{ bin }}?</template>
      <div class="body">
        <p>{{ size }}. The space is free once you empty the {{ bin }}.</p>
        <p v-for="[words, names] in warnings" :key="words" class="warning">
          {{ words }}: {{ names.join(', ') }}
        </p>
        <div class="actions">
          <button type="button" class="bb-button" @click="emit('close')">Cancel</button>
          <button
            type="button"
            class="bb-button danger"
            data-cy="trash-folders-confirm"
            @click="emit('confirm')"
          >
            Move to {{ bin }}
          </button>
        </div>
      </div>
    </ListDialogShell>
  </OverlayHost>
</template>

<style scoped>
.body {
  display: flex;
  flex-direction: column;
  padding: var(--dialog-padding);
  overflow: auto;
  gap: var(--space-6);
}
.body p {
  margin: 0;
  overflow-wrap: anywhere;
}
.warning {
  color: var(--waiting-text);
  font-weight: var(--fw-semibold);
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-4);
}
</style>
