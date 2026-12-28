<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import { assetUrl } from '../../../shared/asset-url'
import { usePersonDocuments } from '../composables/usePersonDocuments'
import { sessionPanel, type PanelAsset } from '../lib/session-panel'
import { SHOWN_FILES } from '../lib/shown-files'
import type { TranscriptState } from '../lib/transcript'
import CardEmpty from './CardEmpty.vue'
import FileRows from './FileRows.vue'
import FilesOrder from './FilesOrder.vue'
import CardSection from './CardSection.vue'
import SessionChanges from './SessionChanges.vue'

const props = defineProps<{ state: TranscriptState; conversation: string }>()
const emit = defineEmits<{ openAsset: [asset: PanelAsset] }>()
const images = ref(false)
const unloaded = ref(new Set<string>())
const here = inject(SHOWN_FILES, null)
const documents = usePersonDocuments()
/** What this conversation showed the person; null until the first reading. */
const shown = computed(() => documents?.shownIn(props.conversation) ?? null)
function open(id: string): void {
  const file = shown.value?.find((one) => one.id === id)
  if (file) void here?.open(file)
}
const assets = computed(() => sessionPanel(props.state).assets)
</script>
<template>
  <div class="session-files" data-cy="session-files">
    <CardSection
      class="card-files"
      icon="#i-file"
      fold="brobot2.cardFilesFolded"
      data-cy="card-files"
    >
      <template #title>For you</template>
      <template v-if="shown && shown.length > 1" #action><FilesOrder /></template>
      <FileRows
        v-if="shown?.length"
        class="shown-rows"
        :files="shown"
        :can-open="here?.canOpen ?? false"
        :failures="here?.failures"
        :opening="here?.opening"
        collection="here"
        @open-document="open"
      />
      <CardEmpty
        v-else-if="shown"
        icon="#i-file"
        says="No files for you here yet."
        hint="Ask an agent to make a page for you."
        data-cy="card-files-empty"
      />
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
  </div>
</template>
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
.shown-rows {
  max-width: none;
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
