<script setup lang="ts">
import { computed, ref } from 'vue'
import { assetUrl } from '../../../shared/asset-url'
import { filterKeptFiles, FILES_DID_NOT_ANSWER, type FilesRead } from '../lib/files-kept'
import { sessionPanel, type PanelAsset } from '../lib/session-panel'
import type { TranscriptState } from '../lib/transcript'
import AllFilesDialog from './AllFilesDialog.vue'
import FileRows from './FileRows.vue'
import OverlayHost from './OverlayHost.vue'
import SearchBox from './SearchBox.vue'
import CardSection from './CardSection.vue'
import SessionChanges from './SessionChanges.vue'

const props = defineProps<{ state: TranscriptState; read: FilesRead | null; canOpen: boolean }>()
const emit = defineEmits<{ openDocument: [resourceId: string]; openAsset: [asset: PanelAsset] }>()
const query = ref('')
const all = ref(false)
const images = ref(false)
const unloaded = ref(new Set<string>())
const kept = computed(() => [...(props.read?.files ?? [])].sort((a, b) => b.keptAt - a.keptAt))
const matching = computed(() => filterKeptFiles(kept.value, query.value))
const tiles = computed(() => matching.value.slice(0, 4))
const assets = computed(() => sessionPanel(props.state).assets)
</script>
<template>
  <div class="session-files" data-cy="session-files">
    <CardSection
      class="card-files"
      icon="#i-file"
      :count="read ? kept.length : undefined"
      fold="brobot2.cardFilesFolded"
      data-cy="card-files"
    >
      <template #title>Conversation files</template>
      <template #action>
        <button
          v-if="kept.length"
          type="button"
          class="text-action"
          aria-haspopup="dialog"
          data-cy="card-files-all"
          @click="all = true"
        >
          View all
          <svg class="icon" aria-hidden="true"><use href="#i-arrow" /></svg>
        </button>
      </template>
      <SearchBox v-if="kept.length" class="files-filter">
        <input
          v-model="query"
          type="search"
          placeholder="Filter files or task labels…"
          aria-label="Filter conversation files by name or task label"
          data-cy="card-files-filter"
        />
      </SearchBox>
      <p v-if="!read" class="files-why">Files unavailable. Try reopening this conversation.</p>
      <p v-else-if="!kept.length && read.answered" class="files-why">
        No files yet. Added files will appear here.
      </p>
      <p v-else-if="kept.length && !matching.length" class="files-why" data-cy="card-files-why">
        No matching files. Try another name or task label.
      </p>
      <template v-else-if="kept.length">
        <FileRows
          class="recent-files"
          :files="tiles"
          :can-open="canOpen"
          collection="card"
          @open-document="emit('openDocument', $event)"
        />
        <p class="files-caption" data-cy="card-files-caption">
          {{ tiles.length }} of {{ matching.length }} {{ matching.length === 1 ? 'file' : 'files'
          }}{{ matching.length < kept.length ? ` · ${kept.length} in all` : '' }}
        </p>
      </template>
      <p v-if="read && !read.answered" class="files-stale bb-note-box" data-cy="card-files-stale">
        {{ FILES_DID_NOT_ANSWER }}
      </p>
    </CardSection>

    <CardSection
      v-if="assets.length > 0"
      class="card-images"
      :open="images"
      @toggle="images = !images"
      icon="#i-image"
      :count="assets.length"
      data-cy="panel-assets"
    >
      <template #title>Generated images</template>
      <ul class="tiles">
        <li v-for="asset in assets" :key="asset.key">
          <button
            class="tile"
            type="button"
            data-cy="panel-asset"
            :data-item="asset.itemId"
            :title="asset.prompt ? `Open this image — ${asset.prompt}` : 'Open this image'"
            @click="emit('openAsset', asset)"
          >
            <span class="thumb" aria-hidden="true">
              <svg v-if="unloaded.has(asset.key)" class="icon"><use href="#i-image" /></svg>
              <img
                v-else
                :src="assetUrl(asset.path)"
                alt=""
                loading="lazy"
                @error="unloaded = new Set(unloaded).add(asset.key)"
              />
            </span>
            <span class="tile-name" :title="asset.name">{{ asset.name }}</span>
            <span class="tile-kind">Image</span>
          </button>
        </li>
      </ul>
    </CardSection>
    <SessionChanges :state="state" />
    <OverlayHost v-if="all" label="All files" @close="all = false">
      <AllFilesDialog
        :files="kept"
        :can-open="canOpen"
        :query="query"
        :stale="read !== null && !read.answered"
        @close="all = false"
        @open-document="(resourceId) => emit('openDocument', resourceId)"
      />
    </OverlayHost>
  </div>
</template>
<style scoped src="./SectionAction.css"></style>
<style scoped>
.session-files {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  overflow-y: auto;
  gap: var(--space-5);
  padding: var(--space-6);
}
.session-files > * {
  flex: none;
  min-width: 0;
}
/* The Files box: a filter, four tiles, a caption. */
.files-filter {
  margin-top: var(--space-4);
  --search-font-size: var(--type-caption);
}

.files-why {
  margin: var(--space-4) 0 0;
  color: var(--faint);
  font-size: var(--type-caption);
}

.recent-files {
  max-width: none;
}

.files-caption {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  margin: var(--space-4) 0 0;
  color: var(--text-soft);
  font-size: var(--type-caption);
  font-weight: var(--fw-semibold);
  gap: var(--space-3);
}

/* ⚑ **One tile per file** — as many to a row as the column holds, never narrower than a name. */
.tiles {
  display: grid;
  margin: 0;
  padding: 0;
  gap: var(--space-4);
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
  list-style: none;
}

.tile {
  display: flex;
  width: 100%;
  min-width: 0;
  flex-direction: column;
  padding: var(--space-3) var(--space-3) var(--space-4);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius);
  background: var(--panel);
  color: inherit;
  cursor: pointer;
  font: inherit;
  gap: var(--space-2);
  text-align: left;
}

.tile:hover {
  border-color: var(--accent-border);
}

.thumb {
  display: flex;
  overflow: hidden;
  align-items: center;
  justify-content: center;
  margin-bottom: var(--space-2);
  border-radius: var(--radius-xs);
  aspect-ratio: 4 / 3;
  background: var(--wash-2);
}

.thumb .icon {
  width: 22px;
  height: 22px;
  color: var(--faint);
}

.thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.tile-name {
  overflow: hidden;
  color: var(--text);
  font-size: var(--type-small);
  font-weight: var(--fw-semibold);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tile-kind {
  color: var(--muted);
  font-size: var(--type-caption);
}
</style>
