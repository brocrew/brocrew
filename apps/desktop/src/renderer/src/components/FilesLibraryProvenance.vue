<script setup lang="ts">
import { nextTick } from 'vue'
import { fullTime } from '../lib/clock'
import { libraryFailureSays, type FilesLibraryController } from '../composables/useFilesLibrary'
const props = defineProps<{ library: FilesLibraryController }>()
type Placement = NonNullable<typeof props.library.opened.value>['file']
function taskName(file: Placement): string {
  return file.pieceTitle ? `${file.label} · ${file.pieceTitle}` : file.label
}
function navigate(file: Placement): void {
  props.library.navigatePreviewTask(file)
  void nextTick(() => props.library.searchElement.value?.focus())
}
function refreshLibrary(): void {
  props.library.closePreview()
  void props.library.refresh()
}
</script>
<template>
  <details v-if="props.library.opened.value" class="provenance" data-cy="files-provenance">
    <summary>
      Where this file is kept<span v-if="props.library.provenance.value">
        · {{ props.library.provenance.value.total }} keeps ({{
          props.library.provenance.value.matching
        }}
        in this view)</span
      >
    </summary>
    <div class="placements">
      <p v-if="props.library.provenanceBusy.value">Reading kept locations…</p>
      <p v-if="props.library.provenanceError.value" data-cy="files-provenance-error">
        {{ libraryFailureSays(props.library.provenanceError.value) }}
        <button
          v-if="
            ['cursor-expired', 'invalid-cursor'].includes(props.library.provenanceError.value.cause)
          "
          type="button"
          data-cy="files-provenance-refresh"
          @click="refreshLibrary"
        >
          Close and refresh files
        </button>
        <button
          v-else
          type="button"
          :disabled="props.library.provenanceBusy.value"
          data-cy="files-provenance-retry"
          @click="props.library.readProvenance()"
        >
          Retry locations
        </button>
      </p>
      <template v-if="props.library.provenance.value">
        <p v-if="props.library.provenance.value.stale">
          Locations are out of date. Refresh the library.
          <button type="button" @click="refreshLibrary">Close and refresh files</button>
        </p>
        <ul>
          <li
            v-for="keep in props.library.provenance.value.keeps"
            :key="keep.file.resourceId"
            data-cy="files-placement"
            :data-matching="keep.matching"
          >
            <strong>{{ keep.file.title }}</strong
            ><span
              >{{ keep.file.name
              }}<span v-if="keep.file.clipped"> · Display details shortened</span></span
            >
            <span
              ><button
                v-if="library.searchElement.value"
                type="button"
                @click="navigate(keep.file)"
              >
                {{ taskName(keep.file) }}
              </button>
              <template v-else>{{ taskName(keep.file) }}</template>
              · {{ keep.file.role === 'made' ? 'Made' : 'Input' }} ·
              {{ keep.matching ? 'In this view' : 'Outside this view' }}</span
            >
            <span
              >{{ keep.file.addedBy?.name ?? 'Person' }} · Kept
              {{ fullTime(keep.file.keptAt) }}</span
            >
          </li>
        </ul>
        <p>
          {{ props.library.provenance.value.keeps.length }} of
          {{ props.library.provenance.value.total }} keeps loaded
        </p>
        <button
          v-if="props.library.provenance.value.next"
          type="button"
          :disabled="props.library.provenanceBusy.value"
          data-cy="files-provenance-more"
          @click="props.library.readProvenance(true)"
        >
          Load more locations
        </button>
      </template>
    </div>
  </details>
</template>
<style scoped>
.provenance {
  flex: none;
  min-width: 0;
  border-bottom: var(--border-width) solid var(--line);
  padding: 8px 12px;
  color: var(--text-soft);
  font-size: var(--type-small);
  line-height: var(--leading-normal);
}
summary {
  cursor: pointer;
  overflow-wrap: anywhere;
}
.placements {
  max-height: 220px;
  overflow: auto;
  padding-top: 8px;
}
.placements ul {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  gap: 12px;
}
.placements li {
  display: grid;
  gap: 3px;
  overflow-wrap: anywhere;
}
.placements li[data-matching='false'] {
  color: var(--muted);
}
.placements p {
  margin: 6px 0;
}
.placements button {
  color: var(--accent-text);
  font: inherit;
  border: 0;
  background: transparent;
  text-align: start;
  cursor: pointer;
  padding: 2px 0;
  text-decoration: underline;
}
</style>
