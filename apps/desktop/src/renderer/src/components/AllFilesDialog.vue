<script setup lang="ts">
import ListDialogShell from './ListDialogShell.vue'
import ListFilters from './ListFilters.vue'
import { computed, ref } from 'vue'
import type { KeptFile } from '../../../shared/runtime-ipc'
import { libraryKind } from '../../../shared/files-library'
import { FILES_DID_NOT_ANSWER, filterKeptFiles } from '../lib/files-kept'
import FileRows from './FileRows.vue'

/**
 * View all opens a popup for every file the agent added, grouped by task or sorted by date or name. Search name, title and work; filter by kind and show the match count. Opening a row uses the shared viewer.
 */
const props = defineProps<{
  files: readonly KeptFile[]
  canOpen: boolean
  stale?: boolean
  /** The search the card's filter box already holds. */
  query?: string
}>()

const emit = defineEmits<{ close: []; openDocument: [resourceId: string] }>()

type Kind = 'all' | 'document' | 'image'
const KINDS: readonly { key: Kind; label: string }[] = [
  { key: 'all', label: 'All files' },
  { key: 'document', label: 'Documents' },
  { key: 'image', label: 'Images' },
]
const kind = ref<Kind>('all')
const sort = ref<'task' | 'recent' | 'name'>('task')
const query = ref(props.query ?? '')

const matchesKind = (file: KeptFile, requested: Kind): boolean => {
  const kind = libraryKind(file.name)
  return requested === 'all' || kind === (requested === 'image' ? 'images' : 'documents')
}

const counts = computed(() => ({
  all: props.files.length,
  image: props.files.filter((file) => matchesKind(file, 'image')).length,
  document: props.files.filter((file) => matchesKind(file, 'document')).length,
}))

const shown = computed(() => {
  const kept = filterKeptFiles(props.files, query.value).filter((file) =>
    matchesKind(file, kind.value),
  )
  return sort.value === 'name'
    ? [...kept].sort((a, b) => a.title.localeCompare(b.title))
    : [...kept].sort((a, b) => b.keptAt - a.keptAt)
})

// Walk the filtered list newest first so each task takes its most recent file's place.
const groups = computed(() => {
  if (sort.value !== 'task') return [{ key: 'all', title: '', files: shown.value }]
  const byTask = new Map<string, { key: string; title: string; files: KeptFile[] }>()
  for (const file of shown.value) {
    const group = byTask.get(file.piece)
    if (group) group.files.push(file)
    else
      byTask.set(file.piece, {
        key: file.piece,
        title: file.pieceTitle ? file.label + ' · ' + file.pieceTitle : file.label,
        files: [file],
      })
  }
  return [...byTask.values()]
})

function open(resourceId: string): void {
  emit('openDocument', resourceId)
  emit('close')
}
</script>

<template>
  <ListDialogShell title-id="all-files-title" data-cy="all-files-dialog" @close="emit('close')">
    <template #title>All files</template>
    <template #search>
      <input
        v-model="query"
        type="search"
        placeholder="Search files, types or task labels…"
        aria-label="Search all files"
        data-cy="all-files-search"
      />
    </template>
    <template #controls>
      <div class="list-controls">
        <ListFilters
          v-model="kind"
          label="Show files"
          :options="KINDS"
          :counts="counts"
          cy="all-files-filter"
        />
        <select v-model="sort" class="list-sort" aria-label="Sort files" data-cy="all-files-sort">
          <option value="task">By task</option>
          <option value="recent">Newest first</option>
          <option value="name">Name A–Z</option>
        </select>
      </div>
      <p class="list-count" role="status" data-cy="all-files-count">
        {{ shown.length }} {{ shown.length === 1 ? 'file' : 'files' }}
      </p>
    </template>
    <template #results>
      <template v-if="shown.length">
        <section v-for="group in groups" :key="group.key">
          <h3 v-if="group.title" data-cy="files-task">{{ group.title }}</h3>
          <FileRows
            class="all-files-rows"
            :files="group.files"
            :can-open="canOpen"
            collection="card"
            @open-document="open"
          />
        </section>
      </template>
      <p v-else class="list-empty" data-cy="all-files-empty">No file matches this view.</p>
      <p v-if="props.stale" class="bb-note-box" role="status">
        {{ FILES_DID_NOT_ANSWER }}
      </p>
    </template>
  </ListDialogShell>
</template>

<style scoped>
h3 {
  margin: var(--space-4) 0;
  font-size: var(--type-small);
  overflow-wrap: anywhere;
}
.all-files-rows {
  max-width: none;
  margin: 0;
}
</style>
