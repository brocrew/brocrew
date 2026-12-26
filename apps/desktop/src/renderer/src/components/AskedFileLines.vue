<script setup lang="ts">
import type { PermissionRequestEvent } from '../lib/transcript'
import { nothingUnseen } from '../lib/text-as-it-is-sent'
import DiffBody from './DiffBody.vue'

/** The lines an agent wants to change in one file, or in several, each under its name. */
defineProps<{ files: Files }>()

type Files = NonNullable<PermissionRequestEvent['fileChanges']>
const TO_A_FILE: Readonly<Record<Files[number]['status'], string>> = {
  added: 'New file',
  replaced: 'Replace',
  modified: 'Change',
  deleted: 'Delete',
  renamed: 'Rename',
  touched: 'Write',
}
</script>

<template>
  <div v-for="(file, index) in files" :key="index" data-cy="permission-file">
    <p v-if="files.length > 1" class="name">
      {{ TO_A_FILE[file.status] }}: {{ nothingUnseen(file.path)
      }}{{ file.oldPath ? ` (from ${nothingUnseen(file.oldPath)})` : '' }}
    </p>
    <DiffBody v-if="file.lines" :source="nothingUnseen(file.lines)" lines-only />
  </div>
</template>

<style scoped>
.name {
  margin: 0;
  color: var(--muted);
  font: inherit;
}
</style>
