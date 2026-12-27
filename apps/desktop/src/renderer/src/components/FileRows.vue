<script setup lang="ts">
import { computed, ref } from 'vue'
import type { QuestionFiles } from '../../../shared/question-contracts'
import type { PathsHere } from '../composables/useMessagePaths'
import { clockTime } from '../../../shared/clock'
import { localFormat } from '../../../shared/local-time'
import type { PersonDocument } from '../../../shared/person-documents'
import type { KeptFile } from '../../../shared/runtime-ipc'
import { usePersonDocuments } from '../composables/usePersonDocuments'
import { documentSays } from '../lib/person-documents'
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
type FileRow = KeptFile | QuestionFiles[number] | PersonDocument

const props = defineProps<{
  files: readonly FileRow[]
  paths?: PathsHere | null
  /** `documents`: the person's documents of the workspace; `here`: one conversation's. */
  collection?: 'library' | 'documents' | 'here'
  matchingKeeps?: ReadonlyMap<string, number>
  /** ⚑ `true` where a reader can open a file, so each row is a press. */
  canOpen: boolean
}>()

const emit = defineEmits<{
  openDocument: [resourceId: string, opener: HTMLElement]
}>()

const failure = ref<string | null>(null)
const documents = usePersonDocuments()
const documentMeta = (file: PersonDocument): string => {
  const says = documentSays(file, documents?.shownBy(file) ?? null)
  const from = props.collection === 'here' ? null : (documents?.from(file) ?? null)
  return from === null ? says : `${from} · ${says}`
}
/** Where a row's file sits when it opens there: a file a question or a person attached. */
const pathOf = (file: FileRow): string | undefined =>
  'path' in file && !('opens' in file) ? file.path : undefined
const keyOf = (file: FileRow): string =>
  'resourceId' in file
    ? file.resourceId
    : 'opens' in file
      ? file.id
      : 'path' in file
        ? file.path
        : file.resource
const nameOf = (file: FileRow): string =>
  'title' in file
    ? file.title
    : 'path' in file
      ? (file.name ?? file.path.split(/[\\/]/).at(-1) ?? '')
      : file.name
const canOpen = (file: FileRow): boolean => {
  if ('opens' in file) return props.canOpen && file.opens !== 'nowhere'
  return pathOf(file) !== undefined ? props.paths != null : props.canOpen
}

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

const KIND_WORD: Readonly<Record<string, string>> = {
  image: 'IMG',
  markdown: 'MD',
  address: 'LINK',
}
const KIND_ICON: Readonly<Record<string, string>> = { image: '#i-image', folder: '#i-folder' }
const kindOf = (file: FileRow): string => ('form' in file && file.form) || ''
const formatOf = (file: FileRow): string =>
  KIND_WORD[kindOf(file)] ?? (kindOf(file).toUpperCase() || '?')

const itemHook = computed(() => {
  if (props.collection === 'library') return 'library-file'
  if (props.collection === 'documents' || props.collection === 'here') return 'document-row'
  return 'file-row'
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
        :title="
          'resourceId' in file ? fileTitleSays(file) : 'opens' in file ? file.path : nameOf(file)
        "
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
              <use :href="KIND_ICON[kindOf(file)] ?? '#i-file'" />
            </svg>
            <span v-if="collection && 'form' in file">{{ formatOf(file) }}</span>
          </span>
          <span class="title file-title">{{ nameOf(file) }}</span>
          <span v-if="'role' in file && collection !== 'library'" class="role">{{
            ROLE_WORD[file.role]
          }}</span>
        </span>
        <template v-if="'opens' in file">
          <span v-if="file.about" class="meta file-about">{{ file.about }}</span>
          <span class="meta file-meta">{{ documentMeta(file) }}</span>
          <span
            v-if="documents?.refused.value?.id === file.id"
            class="meta file-refused"
            role="status"
            >{{ documents.refused.value.why }}</span
          >
        </template>
        <span
          v-else-if="collection && 'resourceId' in file"
          class="meta file-meta"
          :title="fullTime(file.keptAt)"
        >
          <span class="file-tag" :title="file.pieceTitle ?? file.label">{{ file.label }}</span>
          · {{ addedBySays(file) }} ·
          <time
            class="kept-time"
            :datetime="new Date(file.keptAt).toISOString()"
            :title="fullTime(file.keptAt)"
            >{{ shortTime(file.keptAt) }}</time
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

.documents .file-row,
.here .file-row {
  padding: var(--space-7);
  gap: var(--space-2);
}

.here .file-row {
  padding: var(--space-5);
}

.documents .file-title,
.documents .meta,
.here .file-title,
.here .meta,
.library .file-title,
.library .file-meta,
.library .extra {
  font-size: var(--type-small);
}

.documents .meta,
.here .meta,
.library .file-meta,
.extra {
  white-space: normal;
  overflow-wrap: anywhere;
}

.documents .file-title,
.here .file-title,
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

.file-about {
  color: var(--text-soft);
}

.file-refused {
  color: var(--danger-text);
}
</style>
