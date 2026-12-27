<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { QuestionFiles } from '../../../shared/question-contracts'
import type { PathsHere } from '../composables/useMessagePaths'
import { clockTime } from '../../../shared/clock'
import { localFormat } from '../../../shared/local-time'
import type { PersonDocument } from '../../../shared/person-documents'
import type { KeptFile } from '../../../shared/runtime-ipc'
import { usePersonDocuments } from '../composables/usePersonDocuments'
import { useWhoCalledWhom } from '../composables/useWhoCalledWhom'
import type { FileMark } from '../composables/useFilesAttention'
import { documentSays } from '../lib/person-documents'
import { fullTime } from '../lib/clock'
import {
  fileKind,
  isForTheAgent,
  shownKey,
  SHOWN_FAILURE_SAYS,
  shownSays,
  shownTitle,
  type ShownFailure,
  type ShownFile,
} from '../lib/shown-files'
import { fileManagerHere } from '../lib/this-computer'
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
type FileRow = KeptFile | QuestionFiles[number] | PersonDocument | ShownFile

const props = defineProps<{
  files: readonly FileRow[]
  paths?: PathsHere | null
  /**
   * `documents`: the person's documents of the workspace; `here`: one conversation's; `answer`:
   * those an agent showed in it, one line each with its presses.
   */
  collection?: 'library' | 'documents' | 'here' | 'answer'
  matchingKeeps?: ReadonlyMap<string, number>
  marks?: ReadonlyMap<string, FileMark>
  /** ⚑ `true` where a reader can open a file, so each row is a press. */
  canOpen: boolean
  /** Every shown file opens beside this page, whatever a window does with it. */
  beside?: boolean
  /** Whether a file of this computer can be shown in its folder here. */
  canReveal?: boolean
  /** By document, how the last press on it ended when it led nowhere. */
  failures?: ReadonlyMap<string, ShownFailure>
  /** The document a press is opening. */
  opening?: string | null
}>()

const emit = defineEmits<{
  openDocument: [resourceId: string, opener: HTMLElement]
  revealDocument: [resourceId: string]
}>()

const failure = ref<string | null>(null)
const documents = usePersonDocuments()
const { goTo } = useWhoCalledWhom()
const documentMeta = (file: PersonDocument): string =>
  documentSays(file, documents?.shownBy(file) ?? null)
/** By listed file, the name of the conversation it was last shown in. */
const cameFrom = computed(() => {
  const names = new Map<string, string>()
  if (props.collection !== 'documents') return names
  for (const file of props.files) {
    const name = 'opens' in file && 'id' in file ? documents?.from(file) : null
    if (name != null) names.set(keyOf(file), name)
  }
  return names
})
/** That name is a press of its own, which can't stand in a row that is one press. */
const leadsBack = (file: FileRow): boolean => goTo.value !== null && cameFrom.value.has(keyOf(file))
/** Where a row's file sits when it opens there: a file a question or a person attached. */
const pathOf = (file: FileRow): string | undefined =>
  'path' in file && !('opens' in file) ? file.path : undefined
const keyOf = (file: FileRow): string =>
  'resourceId' in file
    ? file.resourceId
    : 'opens' in file
      ? 'id' in file
        ? file.id
        : shownKey(file)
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
    const row = event.currentTarget as HTMLElement
    const opener = leadsBack(file) ? row.querySelector('button')! : row
    // A press beside the title leaves it no focus, and the viewer gives back what it finds.
    opener.focus({ preventScroll: true })
    emit('openDocument', keyOf(file), opener)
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

const kindOf = (file: FileRow) =>
  fileKind({ ...file, name: 'name' in file && file.name ? file.name : nameOf(file) })

const fileManager = fileManagerHere()
/** What a press on a shown file says it does; null where none can open it. */
const openSays = (file: ShownFile): string | null => {
  if (!props.canOpen || file.document === null) return null
  if (props.beside) return 'Open'
  return file.opens === 'preview' ? 'Preview' : null
}
const failureOf = (file: ShownFile): ShownFailure | undefined => props.failures?.get(shownKey(file))
const folderSays = (file: ShownFile): string =>
  `${String(file.form) === 'folder' ? 'Open' : 'Show'} in ${fileManager}`
/** Why the last press on a listed file led nowhere; the whole row is the press to try again. */
const refusedSays = (file: PersonDocument): string | null => {
  const failure = props.failures?.get(file.id)
  if (failure === undefined) return null
  return `${SHOWN_FAILURE_SAYS[failure]}${isForTheAgent(failure) ? '' : ' Select to retry.'}`
}
/** Only a server keeps a person waiting long enough to say so. */
const isOpening = (file: PersonDocument | ShownFile): boolean =>
  file.server !== null && props.opening === ('id' in file ? file.id : shownKey(file))
/** The shown file pressed last: its presses give way to why it led nowhere. */
let pressed: HTMLElement | null = null
function openShown(file: ShownFile, event: MouseEvent): void {
  pressed = event.currentTarget as HTMLElement
  emit('openDocument', shownKey(file), pressed)
}
function revealShown(file: ShownFile, event: MouseEvent): void {
  pressed = event.currentTarget as HTMLElement
  emit('revealDocument', shownKey(file))
}
/** A failed press is made again: the one that opens, or the folder for a file that has none. */
const again = (file: ShownFile, event: MouseEvent): void =>
  openSays(file) === null ? revealShown(file, event) : openShown(file, event)
// Found before the press is gone, so the keyboard, and what is read aloud, stay in its row.
watch(
  () => props.failures && [...props.failures],
  () => {
    const acts = pressed === document.activeElement ? pressed?.closest('.acts') : null
    pressed = null
    if (!acts) return
    void nextTick(() => {
      // Not once the viewer has opened over it and holds the keyboard.
      if (document.activeElement !== document.body) return
      const next =
        acts.querySelector<HTMLElement>('button') ?? acts.querySelector<HTMLElement>('.failed')
      next?.focus()
    })
  },
)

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
      <div v-if="'document' in file" class="file-row flat shown" data-cy="shown-file">
        <span class="what">
          <span class="glyph" aria-hidden="true">
            <svg class="icon"><use :href="kindOf(file).glyph" /></svg>
            {{ kindOf(file).word }}
          </span>
          <!-- The title does what the first press on the right does, so the keyboard stops once. -->
          <component
            :is="openSays(file) ? 'button' : 'span'"
            v-bind="openSays(file) ? { type: 'button', tabindex: -1 } : {}"
            class="title"
            :title="file.title"
            @click="openSays(file) && openShown(file, $event)"
            >{{ shownTitle(file) }}</component
          >
        </span>
        <!-- A purpose too long to stand beside the presses is left to Files, which has it too. A web
             address and a note of what changed stand only here, so their words are cut instead. -->
        <span
          v-if="shownSays(file)"
          class="what"
          :class="props.canOpen && (file.isNew && file.document !== null ? 'purpose' : 'only-here')"
        >
          <span class="mark" data-cy="shown-file-mark">{{ shownSays(file)!.mark }}</span>
          <span
            v-if="shownSays(file)!.words"
            class="words"
            :title="shownSays(file)!.words"
            data-cy="shown-file-words"
            >{{ shownSays(file)!.words }}</span
          >
        </span>
        <span class="acts">
          <span v-if="isOpening(file)" class="failed" role="status" data-cy="shown-file-opening"
            >Opening…</span
          >
          <span
            v-else-if="failureOf(file)"
            class="failed"
            tabindex="-1"
            data-cy="shown-file-failed"
            >{{ SHOWN_FAILURE_SAYS[failureOf(file)!] }}</span
          >
          <button
            v-if="failureOf(file) && !isForTheAgent(failureOf(file)!)"
            type="button"
            data-cy="shown-file-again"
            :aria-label="`${SHOWN_FAILURE_SAYS[failureOf(file)!]} Try again: ${file.title}`"
            @click="again(file, $event)"
          >
            Try again
          </button>
          <!-- The window hands a web address to the person's own browser, as it does any link. -->
          <a
            v-if="file.document === null"
            :href="file.path"
            target="_blank"
            rel="noreferrer"
            data-cy="shown-file-link"
            :aria-label="`Open in browser: ${file.title}`"
          >
            <svg class="icon"><use href="#i-open" /></svg>
            Open in browser
          </a>
          <template v-else-if="!failureOf(file)">
            <button
              v-if="openSays(file)"
              type="button"
              data-cy="shown-file-open"
              :aria-label="`${openSays(file)}: ${file.title}`"
              @click="openShown(file, $event)"
            >
              <svg class="icon"><use :href="beside ? '#i-open' : '#i-eye'" /></svg>
              {{ openSays(file) }}
            </button>
            <button
              v-if="props.canReveal && file.server === null"
              type="button"
              data-cy="shown-file-reveal"
              :aria-label="`${folderSays(file)}: ${file.title}`"
              @click="revealShown(file, $event)"
            >
              <svg class="icon"><use href="#i-folder" /></svg>
              {{ folderSays(file) }}
            </button>
            <span
              v-else-if="file.server !== null && file.opens === 'nowhere'"
              class="failed"
              :title="file.path"
              data-cy="shown-file-place"
              >{{ file.server }}</span
            >
          </template>
        </span>
      </div>
      <component
        v-else
        :is="canOpen(file) && !leadsBack(file) ? 'button' : 'div'"
        v-bind="canOpen(file) && !leadsBack(file) ? { type: 'button' } : {}"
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
              <use :href="kindOf(file).glyph" />
            </svg>
            <span v-if="collection && 'form' in file">{{ kindOf(file).word }}</span>
          </span>
          <!-- Where the row is no button, this is its press for the keyboard: a click reaches the row. -->
          <component
            :is="canOpen(file) && leadsBack(file) ? 'button' : 'span'"
            v-bind="canOpen(file) && leadsBack(file) ? { type: 'button' } : {}"
            class="title file-title"
            >{{ nameOf(file) }}</component
          >
          <span v-if="'id' in file && marks?.has(file.id)" class="mark" data-cy="document-mark">{{
            marks.get(file.id)
          }}</span>
          <svg v-if="canOpen(file) && !collection" class="icon opens" aria-hidden="true">
            <use href="#i-open" />
          </svg>
          <span v-if="'role' in file && collection !== 'library'" class="role">{{
            ROLE_WORD[file.role]
          }}</span>
        </span>
        <template v-if="'opens' in file">
          <span v-if="file.about" class="meta file-about">{{ file.about }}</span>
          <span class="meta file-meta"
            ><button
              v-if="leadsBack(file)"
              type="button"
              role="link"
              class="came-from"
              data-cy="document-from"
              @click.stop="goTo?.(file.conversations[0]!, 'conversation')"
            >
              {{ cameFrom.get(file.id) }}</button
            ><template v-else>{{ cameFrom.get(file.id) }}</template
            >{{ cameFrom.has(file.id) ? ' · ' : '' }}{{ documentMeta(file) }}</span
          >
          <span v-if="isOpening(file)" class="meta" role="status" data-cy="document-opening"
            >Opening…</span
          >
          <span v-else-if="refusedSays(file)" class="meta file-refused" role="status">{{
            refusedSays(file)
          }}</span>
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

.file-title:is(button),
.came-from {
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
  font-family: inherit;
  text-align: left;
}

.came-from {
  display: inline;
  color: var(--accent-text-soft);
  font-size: inherit;
}

.came-from:hover {
  text-decoration: underline;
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

.answer {
  max-width: none;
  gap: var(--space-3);
}

.shown {
  min-height: 36px;
  flex-flow: row wrap;
  align-items: center;
  padding: var(--space-1) var(--space-5);
  gap: 0 var(--space-3);
}

/* Titles under one another begin at one place, whatever their kind. */
.shown .glyph {
  min-width: 4.5em;
}

.what {
  display: flex;
  min-width: 0;
  max-width: 100%;
  align-items: center;
  gap: var(--space-3);
}

.what > .title {
  padding: 0;
  border: 0;
  background: none;
  font-family: inherit;
  font-size: var(--type-body);
  line-height: var(--leading-normal);
  text-align: left;
}

.what > button.title {
  cursor: pointer;
}

.what > button.title:hover {
  color: var(--accent-text-soft);
}

.mark {
  flex: none;
  padding: var(--space-1) var(--space-3);
  border-radius: var(--radius-xs);
  background: var(--accent-fill);
  color: var(--accent-text);
  font-size: var(--type-caption);
  font-weight: var(--fw-semibold);
}

/* One line high: words that don't fit beside the mark wrap out of sight. */
.purpose {
  overflow: hidden;
  min-width: 3.1em;
  height: 1.85em;
  flex: 1 1 0;
  flex-wrap: wrap;
  font-size: var(--type-small);
  row-gap: 1.85em;
}

.only-here {
  min-width: 8em;
  flex: 1 1 0;
}

/* The first line fills the box, so the mark stands level with the title when its words are gone. */
.purpose::before {
  height: 1.85em;
  margin-right: calc(-1 * var(--space-3));
  content: '';
}

.purpose > .words {
  flex: none;
}

.words {
  overflow: hidden;
  min-width: 0;
  flex: 0 1 auto;
  color: var(--text-soft);
  font-size: var(--type-small);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.acts {
  display: flex;
  max-width: 100%;
  flex-wrap: wrap;
  align-items: center;
  margin-left: auto;
}

.acts :is(button, a) {
  display: inline-flex;
  align-items: center;
  padding: var(--space-1) var(--space-4);
  border: 0;
  border-radius: 0;
  background: none;
  color: var(--accent-text-soft);
  cursor: pointer;
  font: inherit;
  font-size: var(--type-small);
  font-weight: var(--fw-semibold);
  gap: var(--space-3);
  text-decoration: none;
}

.acts :is(button, a):last-child {
  padding-right: 0;
}

.acts button + button {
  border-left: var(--border-width) solid var(--line);
}

.acts :is(button, a):hover {
  text-decoration: underline;
}

.acts .icon {
  width: 14px;
  height: 14px;
  color: inherit;
}

.failed {
  color: var(--muted);
  font-size: var(--type-small);
}

.file-refused {
  color: var(--danger-text);
}
</style>
