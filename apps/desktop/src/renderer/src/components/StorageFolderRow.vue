<script setup lang="ts">
import type { StorageEntry } from '../../../shared/storage'
import { storageEntrySize } from '../lib/storage-words'
import StorageRevealLink from './StorageRevealLink.vue'

/** One folder in a Storage list: its name, its size, Show in Finder and, where it opens, the arrow. */
defineProps<{ entry: StorageEntry; revealWord: string; opens?: boolean }>()
defineEmits<{ reveal: []; open: [] }>()
</script>
<template>
  <div class="folder-row">
    <svg class="icon" aria-hidden="true"><use href="#i-folder" /></svg><span>{{ entry.name }}</span
    ><span class="folder-size">{{ storageEntrySize(entry) }}</span
    ><StorageRevealLink
      v-if="!entry.isLink && entry.revealable !== false"
      :reveal-word="revealWord"
      :label="`${revealWord}: ${entry.name}`"
      @reveal="$emit('reveal')"
    /><button
      v-if="opens && entry.isDirectory && !entry.isLink"
      class="drill-arrow"
      type="button"
      :aria-label="`Open ${entry.name}`"
      @click="$emit('open')"
    >
      ›
    </button>
  </div>
</template>
<style scoped>
.folder-row {
  display: flex;
  align-items: center;
  gap: var(--space-8);
  padding: var(--space-1) 0;
  color: var(--muted);
}
.folder-row .icon {
  width: 14px;
  height: 14px;
  flex: none;
}
.folder-row .folder-size {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}
</style>
