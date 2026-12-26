<script setup lang="ts">
import { computed } from 'vue'
import type { PermissionRequestEvent } from '../lib/transcript'
import { nothingUnseen } from '../lib/text-as-it-is-sent'
import DiffBody from './DiffBody.vue'

/** The lines an agent wants to change in one file, or in several, each under its name. */
const props = defineProps<{ files: Files }>()

type Files = NonNullable<PermissionRequestEvent['fileChanges']>
const TO_A_FILE: Readonly<Record<Files[number]['status'], string>> = {
  added: 'New file',
  replaced: 'Replace',
  modified: 'Change',
  deleted: 'Delete',
  renamed: 'Rename',
  touched: 'Write',
}
/** What goes away stands first. It has no lines, so all of it is seen before a long change. */
const inOrder = computed(() => [
  ...props.files.filter(({ status }) => status === 'deleted'),
  ...props.files.filter(({ status }) => status !== 'deleted'),
])
</script>

<template>
  <div v-for="(file, index) in inOrder" :key="index" data-cy="permission-file">
    <p v-if="files.length > 1" class="name">
      {{ TO_A_FILE[file.status] }}: {{ nothingUnseen(file.path)
      }}{{ file.oldPath ? ` (from ${nothingUnseen(file.oldPath)})` : ''
      }}{{ file.takesItsPlace ? ', replaces the file that is there' : '' }}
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
