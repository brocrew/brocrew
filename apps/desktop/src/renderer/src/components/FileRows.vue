<script setup lang="ts">
import { computed, ref } from 'vue'
import type { QuestionFiles } from '../../../shared/question-contracts'
import type { PathsHere } from '../composables/useMessagePaths'
import { clockTime } from '../../../shared/clock'
import { localFormat } from '../../../shared/local-time'
import type { KeptFile } from '../../../shared/runtime-ipc'
import { fullTime } from '../lib/clock'
import { addedBySays, fileTitleSays, ROLE_WORD } from '../lib/files-kept'
import { sizeWords } from '../../../shared/byte-words'

/**
 * # ⚑ UI-002 · the files a card hands over, one row each
 *
 * ⚑ **`07-where-resources-show` §2 item 1**: *"what was handed over here?"* — the give card lists
 * its inputs and the reply card the files it handed back, one row per file: its title, its name,
 * size, who, when, and *input* or *made*. ⚑ A press opens the file in the pane's one viewer.
 *
 * ⛔ **Nothing an agent wrote runs here**: every word is interpolated as text, and the viewer that
 * opens the file never runs it either.
 */
type FileRow = KeptFile | QuestionFiles[number]

const props = defineProps<{
  files: readonly FileRow[]
  paths?: PathsHere | null
  collection?: 'card' | 'library'
  matchingKeeps?: ReadonlyMap<string, number>
  /** ⚑ `true` where a reader can open a file, so each row is a press. */
  canOpen: boolean
}>()

const emit = defineEmits<{
  openDocument: [resourceId: string, opener: HTMLElement]
}>()

const failure = ref<string | null>(null)
/** Where a row's file sits when it opens there: a file a question or a person attached. */
const pathOf = (file: FileRow): string | undefined => ('path' in file ? file.path : undefined)
const keyOf = (file: FileRow): string =>
  'resourceId' in file ? file.resourceId : 'path' in file ? file.path : file.resource
const nameOf = (file: FileRow): string =>
  'resourceId' in file
    ? file.title
    : 'path' in file
      ? (file.name ?? file.path.split(/[\\/]/).at(-1) ?? '')
      : file.name
const canOpen = (file: FileRow): boolean =>
  pathOf(file) !== undefined ? props.paths != null : props.canOpen

// The line under the rows says how the latest press went; an earlier press that ends later says nothing.
let presses = 0
async function open(file: FileRow, event: MouseEvent): Promise<void> {
  if (!canOpen(file)) return
  const press = ++presses
  failure.value = null
  const path = pathOf(file)
  if (path === undefined) {
    emit('openDocument', keyOf(file), event.currentTarget as HTMLElement)
    return
  }
  const yours = 'addedBy' in file && file.addedBy === null
  const said = (await props.paths?.press(path, 'file', yours)) ?? null
  if (press === presses) failure.value = said
}

/** ⚑ The row's second line — its name, size, who and when; its title adds the day. */
const metaSays = (file: KeptFile): string =>
  `${file.name} · ${sizeWords(file.bytes)} · ${addedBySays(file)} · ${clockTime(file.keptAt)}`

const shortTime = localFormat({
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

function formatOf(file: KeptFile): string {
  if (props.collection === 'library') {
    if (file.form === 'image') return 'IMG'
    if (file.form === 'markdown') return 'MD'
    return file.form?.toUpperCase() ?? '?'
  }
  const dot = file.name.lastIndexOf('.')
  return dot > 0 ? file.name.slice(dot + 1).toUpperCase() : ''
}

const itemHook = computed(() => {
  if (props.collection === 'library') return 'library-file'
  return props.collection === 'card' ? 'card-file' : 'file-row'
})
</script>

<template>
  <ul
    v-if="props.files.length"
    class="file-rows"
    :class="[collection, { 'list-view': matchingKeeps }]"
    data-cy="file-rows"
  >
    <li
      v-for="file in props.files"
      :key="keyOf(file)"
      :data-hash="collection === 'library' && 'sha256' in file ? file.sha256 : undefined"
    >
      <component
        :is="canOpen(file) ? 'button' : 'div'"
        v-bind="canOpen(file) ? { type: 'button' } : {}"
        class="file-row"
        :class="{ flat: !canOpen(file) }"
        :data-cy="itemHook"
        :data-document="pathOf(file) === undefined ? keyOf(file) : undefined"
        :data-role="'role' in file ? file.role : undefined"
        :title="'resourceId' in file ? fileTitleSays(file) : nameOf(file)"
        :aria-label="
          collection === 'library' && 'resourceId' in file
            ? `${fileTitleSays(file)} · ${file.label} · ${addedBySays(file)} · ${fullTime(file.keptAt)}${file.path === undefined ? ` · ${sizeWords(file.bytes)}` : ''}`
            : undefined
        "
        @click="open(file, $event)"
      >
        <span class="line">
          <span
            class="glyph"
            :data-kind="'form' in file ? (file.form ?? 'unknown') : undefined"
            aria-hidden="true"
          >
            <svg class="icon">
              <use :href="'form' in file && file.form === 'image' ? '#i-image' : '#i-file'" />
            </svg>
            <span v-if="collection && 'form' in file">{{ formatOf(file) }}</span>
          </span>
          <span class="title file-title">{{ nameOf(file) }}</span>
          <svg v-if="canOpen(file) && !collection" class="icon opens" aria-hidden="true">
            <use href="#i-open" />
          </svg>
          <span v-if="'role' in file && collection !== 'library'" class="role">{{
            ROLE_WORD[file.role]
          }}</span>
        </span>
        <span
          v-if="collection && 'resourceId' in file"
          class="meta file-meta"
          :title="fullTime(file.keptAt)"
        >
          <span class="file-tag" :title="file.pieceTitle ?? file.label">{{ file.label }}</span>
          · {{ addedBySays(file) }} ·
          <time
            class="kept-time"
            :datetime="new Date(file.keptAt).toISOString()"
            :title="fullTime(file.keptAt)"
            >{{ collection === 'library' ? shortTime(file.keptAt) : clockTime(file.keptAt) }}</time
          >
        </span>
        <span
          v-else-if="'resourceId' in file"
          class="meta"
          :title="`${metaSays(file)} (${fullTime(file.keptAt)})`"
          >{{ metaSays(file) }}</span
        >
        <span v-if="matchingKeeps && 'resourceId' in file" class="extra">
          {{ file.name }} · {{ ROLE_WORD[file.role] }} · {{ matchingKeeps.get(file.resourceId) }}
          {{ matchingKeeps.get(file.resourceId) === 1 ? 'keep' : 'keeps' }}
        </span>
      </component>
    </li>
    <li v-if="failure" class="message-path-failure" role="status">{{ failure }}</li>
  </ul>
</template>

<style scoped>
.file-rows {
  display: flex;
  max-width: 480px;
  margin: var(--space-4) 0 0;
  padding: 0;
  flex-direction: column;
  gap: var(--space-2);
  list-style: none;
}

/* ⚑ **One file, one small framed row** — its title and what it is to its piece on the first line,
   its name, size, who and when under it. */
.file-row {
  display: flex;
  width: 100%;
  min-width: 0;
  padding: var(--space-3) var(--space-5);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-md);
  background: var(--panel);
  color: inherit;
  font: inherit;
  flex-direction: column;
  gap: var(--space-1);
  text-align: left;
}

.file-row:not(.flat) {
  cursor: pointer;
}

.file-row:not(.flat):hover {
  border-color: var(--accent);
}

.line {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: var(--space-3);
}

.icon {
  width: 12px;
  height: 12px;
  flex: 0 0 auto;
  color: var(--muted);
}

/* Drawn on the phone, which has no pointer to say that a row can be pressed. */
.opens {
  display: none;
}

.glyph {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-2);
  color: var(--muted);
  font-size: var(--type-caption);
}

.title {
  overflow: hidden;
  min-width: 0;
  flex: 1 1 auto;
  color: var(--text);
  font-size: var(--type-caption);
  font-weight: var(--fw-semibold);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.role {
  flex: 0 0 auto;
  color: var(--muted);
  font-size: var(--type-caption);
}

.meta {
  overflow: hidden;
  color: var(--muted);
  font-size: var(--type-caption);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.library .file-title,
.library .file-meta,
.library .extra {
  font-size: var(--type-small);
}

.library .file-meta,
.extra {
  white-space: normal;
  overflow-wrap: anywhere;
}

.library .file-title {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  white-space: normal;
  overflow-wrap: anywhere;
}

.library.list-view .file-title {
  display: block;
  overflow: visible;
}

.extra {
  color: var(--muted);
}

.card .file-tag {
  padding-inline: var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--accent-mix-12);
  color: var(--accent-text);
  font-weight: var(--fw-semibold);
}

.card .file-row {
  background: var(--accent-mix-5);
}
</style>
