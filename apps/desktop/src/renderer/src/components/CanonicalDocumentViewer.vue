<script setup lang="ts">
import { fileManagerHere } from '../lib/this-computer'
import { computed, ref, useId, watch } from 'vue'
import type {
  KeptFile,
  ResourceDrawing,
  ResourceReading,
  ResourceReveal,
} from '../../../shared/runtime-ipc'
import type { DocumentForm } from '../../../shared/documents'
import { pageUrl } from '../../../shared/page-url'
import { namesADocument } from '../../../shared/person-documents'
import { clockTime } from '../../../shared/clock'
import { fullTime } from '../lib/clock'
import { FORM_WORD, whereFrom } from '../lib/files-kept'
import { sizeWords } from '../../../shared/byte-words'
import type { ResourceRevealer } from '../lib/opening-a-document'
import { SHOWN_FAILURE_SAYS, type ShownFailure } from '../lib/shown-files'
import type { FileNow } from '../composables/useFollowedFile'
import { copyPressed } from '../composables/useMessagePaths'
import { useReadingPlace } from '../composables/useReadingPlace'
import { escaped } from '../lib/named-in-a-reply'
import { copyPathMarkup } from '../lib/the-paths-a-message-names'
import DocumentBody from './DocumentBody.vue'
import DocumentViewerFrame from './DocumentViewerFrame.vue'
import FolderButton from './FolderButton.vue'
import KeptFileDrawing from './KeptFileDrawing.vue'

/**
 * 🔴 **One resource, read in full by the person whose row named it** (510; a resource since D-016).
 *
 * ⚑ **It borrows the paper AND the toggle, which is the standard rather than a styling choice.**
 * A resource is a file a worker handed in to be read, so a text form takes {@link DocumentBody}
 * whole — Markdown to read, Raw to check what was actually written. `WorkflowOutputViewer`'s own
 * ruling (107 §4), one subject over, and this is the same kind of thing: one fetched artefact,
 * addressed by an id, with nothing to poll and nothing to send.
 *
 * ⛔ **Markdown-first, unlike a workflow's output** — ⚠️ **and that is true of ONE form rather than
 * of every resource.** `HO-097` §1 widened what is kept to pages, images and PDFs, so the branch is
 * on {@link ResourceReading.form}, which main derives from the kept name.
 *
 * ## What runs
 *
 * A page an agent showed is drawn by {@link SavedPage}, which alone runs scripts, in a frame that
 * reaches neither the app nor other files' text; its source stands beside it. ⛔ **Everything else is TEXT and by one mechanism**: the only text renderer
 * this panel mounts is {@link DocumentBody}, whose markdown module is configured `html: false` — its own note calls that
 * *"the whole security story"* — so every tag in an agent-written page arrives as escaped text.
 * ⚠️ **No `webview`, no `v-html` and no `srcdoc` for the file's contents** (the one `v-html` is
 * the shared Copy path control, its path escaped), and
 * `a-conversation-a-person-can-read`'s own suite is not the only thing that says so: `635`'s plants
 * a hostile document and measures that nothing ran.
 *
 * 🔴 **D-032 · a kept picture or PDF is DRAWN**, by {@link KeptFileDrawing} alone: a picture as an
 * `<img>`, a PDF in Chromium's own viewer, from main's bytes and type. Its docblock holds the rules.
 * ⚑ Show in Finder is offered for any file this app keeps, by its id.
 *
 * ## ⛔ Where the bytes come from
 *
 * ⚑ This panel draws a row of the app's own `work_resource` table, fetched through main's door and
 * hash-re-checked on the way out — never a fixture.
 */
const props = defineProps<{
  /**
   * ⚑ The id the press named — what Show in Finder asks by, even when the read refused. Absent, the
   * read's own id.
   */
  resourceId?: string
  result: ResourceReading
  /** Fill the host box, including for short text or a refused preview. */
  fillContainer?: boolean
  panel?: boolean
  /**
   * 🔴 **D-032 · a kept picture or PDF, as main handed it to be drawn** — or why not. ⛔ `null` where
   * the file is text, or the surface gave no door to draw by: then the file is told about, not drawn.
   */
  drawing?: ResourceDrawing | null
  /** ⚑ **D-032 · Show in Finder**, by the id. ⛔ Absent, no button is drawn. */
  reveal?: ResourceRevealer
  /** Opens a page in the person's browser, by its id. Absent, no button is drawn. */
  browse?: (id: string) => Promise<ShownFailure | null>
  /**
   * ⚑ **UI-002 · the row the press was drawn from** (`07` §3) — its title, who made it or handed it
   * over, for which piece and when. ⛔ Absent where the press had no row: the header then says what
   * the read itself says.
   */
  file?: KeptFile | null
  /** The title of a document in the person's Files, which has no row of kept work. */
  title?: string
  /** Why what is shown may not be what is in the file; null or absent while it is. */
  now?: FileNow | null
}>()

/** ⚑ The row's facts — only while it names the file this panel read. */
const told = computed(() => {
  const file = props.file ?? null
  return props.result.ok && file !== null && file.resourceId === props.result.resourceId
    ? file
    : null
})

const heading = computed(() => told.value?.title ?? props.title)

/** The page itself, for one an agent showed; one kept with work is shown as its source. */
const page = computed(() =>
  props.result.ok && props.result.form === 'page' && namesADocument(props.result.resourceId)
    ? pageUrl(props.result.resourceId, props.result.path)
    : undefined,
)

/** What a page may be drawn without here: scripts from elsewhere, another page in it, a long film. */
const ONLY_IN_A_BROWSER =
  'script:is([src^="http"], [src^="/"], [src^=".."]), iframe, object, embed, video'
/** What its scripts may ask for in vain: to keep something, to ask the person, to fetch. */
const ASKS_IN_VAIN =
  /\b(?:localStorage|sessionStorage|indexedDB)\b|\b(?:alert|confirm|prompt|fetch)\(|\b(?:from|import)\s*\(?\s*["']https?:/

const partlyDrawn = computed(() => {
  if (page.value === undefined || !props.result.ok) return false
  const text = props.result.text ?? ''
  return (
    ASKS_IN_VAIN.test(text) ||
    new DOMParser().parseFromString(text, 'text/html').querySelector(ONLY_IN_A_BROWSER) !== null
  )
})

const emit = defineEmits<{
  close: []
  /** Show what is in the file now. */
  renew: []
}>()

const stage = ref<HTMLElement | null>(null)
useReadingPlace(() => (props.result.ok ? props.result.text : null), stage)

/**
 * ⛔ **Why there is nothing to show — three causes, three sentences.**
 *
 * ⚠️ **`unreadable` says several things and promises none of them**, deliberately: a sentence
 * claiming *the file is gone* would be wrong about a file sitting right there — absent, not a plain
 * file, or not readable all reach this word. ⛔ A field that says the wrong quiet thing is worse
 * than one that admits it does not know.
 *
 * ⚑ **An id written before D-016 names no resource**, and reads as `no-such-resource`: the
 * documents it named are not kept any more.
 */
const toolbarId = useId()
const fileManager = fileManagerHere()

const REFUSAL: Record<string, string> = {
  'no-such-resource': 'This app is not keeping a file with that id.',
  'no-store': 'No saved-file store available.',
  unreadable: "Couldn't read this file.",
}

/** Truthful fallback when this window received no supported preview. */
const NOT_DRAWN: Readonly<Record<DocumentForm, string>> = {
  markdown: 'No preview for this Markdown file; file is saved.',
  page: 'No preview for this page; file is saved.',
  image: 'No preview for this image; file is saved.',
  pdf: 'PDF preview unavailable; file is saved.',
  file: 'No preview for this format. File saved.',
}

/**
 * 🔴 **D-032 · why a kept picture or PDF is not drawn**, in plain words, each saying what to do.
 * ⚑ Finder is offered where it can open what this window will not: a file too big to draw here.
 */
const notDrawnSays = computed((): string | null => {
  const drawing = props.drawing ?? null
  if (drawing === null || drawing.ok) return null
  const finder = finderOffered.value
  const kind = props.result.ok && props.result.form === 'pdf' ? 'a PDF' : 'an image'
  switch (drawing.reason) {
    case 'too-large':
      return `This file is ${sizeWords(drawing.bytes)}, more than this app draws (${sizeWords(drawing.mostBytes)}).${finder ? ` Try Show in ${fileManager} to open it.` : ''}`
    case 'too-many-pixels':
      return `Too large to show: ${drawing.width} × ${drawing.height} pixels.${finder ? ` Show it in ${fileManager}.` : ''}`
    case 'not-what-its-name-says':
      return `Can’t show this file. Its contents aren’t ${kind}.`
    case 'not-a-picture-or-pdf':
      return 'Can’t show this file. It isn’t an image or a PDF.'
    default:
      return REFUSAL[drawing.reason] ?? 'That file could not be opened.'
  }
})

/** A kept picture or PDF this window can draw, when main handed one over for this very file. */
const drawnFile = computed(() => {
  const drawing = props.drawing ?? null
  return props.result.ok && drawing?.ok && drawing.resourceId === props.result.resourceId
    ? drawing
    : null
})

/** Why nothing is drawn, when neither text nor a picture is on the stage. */
const refusal = computed(() => {
  const result = props.result
  if (!result.ok)
    return {
      text: REFUSAL[result.reason] ?? 'That file could not be opened.',
      cy: 'canonical-document-refusal',
    }
  if (result.text !== null || drawnFile.value !== null) return null
  // A form that encodes no text, and no door to draw it by: it is kept and listed, and this says so
  // rather than drawing an empty file.
  return notDrawnSays.value
    ? { text: notDrawnSays.value, cy: 'canonical-document-undrawn' }
    : {
        // BroCrew keeps no copy of a file an agent showed, so nothing is said of saving.
        text: namesADocument(result.resourceId)
          ? 'No preview for this file.'
          : NOT_DRAWN[result.form],
        cy: 'canonical-document-not-drawn',
      }
})

/**
 * ⚑ **D-032 · Show in Finder, for any file this app keeps** — not for an id it keeps nothing by,
 * nor when it keeps no folder: there is nothing to show.
 */
const shownId = computed(
  () => props.resourceId ?? (props.result.ok ? props.result.resourceId : undefined),
)

const finderOffered = computed(
  () =>
    props.reveal !== undefined &&
    shownId.value !== undefined &&
    (props.result.ok ? !props.result.server : props.result.reason === 'unreadable'),
)

/** What the last Show in Finder said, when it has something to say. */
const revealSaid = ref<string | null>(null)

// Only the latest Show in the file manager press speaks, and none speaks for another file.
let presses = 0
watch(
  () => shownId.value,
  () => {
    presses += 1
    revealSaid.value = null
  },
)

const REVEAL_SAYS: Record<Extract<ResourceReveal, { ok: false }>['reason'], string> = {
  'no-such-resource': REFUSAL['no-such-resource'] ?? '',
  'no-store': REFUSAL['no-store'] ?? '',
  gone: 'The file is no longer where this app kept it.',
  'on-a-server': 'This file is on a server.',
}

async function showInFinder(): Promise<void> {
  const reveal = props.reveal
  const asked = shownId.value
  if (reveal === undefined || asked === undefined) return
  revealSaid.value = null
  const press = ++presses
  const said = await reveal(asked)
  if (press !== presses) return
  // BroCrew keeps no copy of a file an agent showed, so its row and this say the same of it.
  const isGone = !said.ok && said.reason === 'gone' && namesADocument(asked)
  revealSaid.value = said.ok ? null : isGone ? SHOWN_FAILURE_SAYS.gone : REVEAL_SAYS[said.reason]
}

async function openInBrowser(): Promise<void> {
  if (!props.browse || !props.result.ok) return
  revealSaid.value = null
  const press = ++presses
  const failed = await props.browse(props.result.resourceId)
  if (press !== presses || failed === null) return
  revealSaid.value = SHOWN_FAILURE_SAYS[failed]
}

/** The message paths' own Copy control and "Copied" check; the path itself is never drawn. */
const copyControl = computed(() =>
  props.result.ok ? copyPathMarkup(escaped(props.result.path), 'canonical-document-copy-path') : '',
)

async function copyPath(event: MouseEvent): Promise<void> {
  revealSaid.value = null
  if ((await copyPressed(event)) !== null) revealSaid.value = "That path didn't copy. Try again."
}

const nowSays = computed(() => {
  const cy = 'canonical-document-now'
  switch (props.now?.is) {
    case 'changed':
      return [
        {
          text: 'This file has changed.',
          cy,
          press: { says: 'Show it', act: () => emit('renew') },
        },
      ]
    case 'gone':
      return [{ text: 'File not found. This is its last version.', cy }]
    case 'unreadable':
      return [{ text: "Couldn't read this file. This is its last version.", cy }]
    case 'server-unavailable':
      return [{ text: `Server unavailable. This is from ${clockTime(props.now.at)}.`, cy }]
    default:
      return []
  }
})

const notes = computed(() => [
  ...nowSays.value,
  ...(partlyDrawn.value
    ? [{ text: 'Some parts may only work in the browser.', cy: 'canonical-document-partly' }]
    : []),
  ...(revealSaid.value ? [{ text: revealSaid.value, cy: 'canonical-document-revealed' }] : []),
])
</script>

<template>
  <DocumentViewerFrame
    data-cy="canonical-document-viewer"
    :notes="notes"
    :fill-container="fillContainer"
    :refusal="refusal"
    :fill="page !== undefined"
    @close="emit('close')"
  >
    <template #head>
      <component :is="panel && result.ok ? 'details' : 'div'" class="heading">
        <summary
          v-if="panel && result.ok"
          class="name"
          data-cy="canonical-document-name"
          :title="result.name"
        >
          {{ result.name }}
        </summary>
        <!-- ⚑ **UI-002 · the file's title, first** (`07` §3) — its first heading, or its name. -->
        <strong v-if="heading" class="title" data-cy="canonical-document-title" :title="heading">{{
          heading
        }}</strong>
        <!-- ⚑ **The FILE's name, its kind and size, and the id.** The path is not drawn, only
             copied by Copy path; the id is what a person can quote back into a conversation. -->
        <p v-if="result.ok" class="facts">
          <strong v-if="!panel" class="name" data-cy="canonical-document-name">{{
            result.name
          }}</strong>
          <span data-cy="canonical-document-kind"
            >{{ FORM_WORD[result.form] }} · {{ sizeWords(result.bytes) }}</span
          >
          <span
            v-if="!namesADocument(result.resourceId)"
            class="id"
            data-cy="canonical-document-id"
            >{{ result.resourceId }}</span
          >
        </p>
        <strong v-else-if="!heading" class="name">File</strong>
        <!-- ⚑ **UI-002 · who, for which piece, and when** — the row's; a read alone does not say. -->
        <p v-if="told" class="from" data-cy="canonical-document-from">
          {{ whereFrom(told) }} ·
          <span :title="fullTime(told.keptAt)">{{ clockTime(told.keptAt) }}</span>
        </p>
      </component>
    </template>
    <template #actions>
      <div v-if="panel && result.ok && result.text !== null" :id="toolbarId" />
      <button
        v-if="browse && page && result.ok && !result.server"
        type="button"
        class="act finder panel-action"
        aria-label="Open in browser"
        title="Open in browser"
        data-cy="canonical-document-browser"
        @click="openInBrowser"
      >
        <svg class="icon"><use href="#i-open" /></svg>
        <span v-if="!panel">Open in browser</span>
      </button>
      <!-- ⚑ D-032 · Show in the file manager, for any kept file: the id goes to main. -->
      <FolderButton
        v-if="finderOffered"
        class="finder panel-action"
        :aria-label="'Show in ' + fileManager"
        :title="'Show in ' + fileManager"
        data-cy="canonical-document-finder"
        @click="showInFinder"
      >
        <span v-if="!panel">Show in {{ fileManager }}</span>
      </FolderButton>
      <!-- eslint-disable-next-line vue/no-v-html -- the shared Copy path control; the path is escaped. -->
      <span v-if="result.ok" class="copy-path" @click="copyPath" v-html="copyControl"></span>
    </template>

    <slot name="provenance" />
    <!-- 🔴 **635 · the stage branches on the FORM** (`HO-097` §1.3: *"show each type the way a
         person expects"*). ⛔ **And viewing never executes**: text is rendered by `DocumentBody`
         alone, whose renderer is `html: false` — *"the whole security story"* — so a page arrives
         as escaped text and its script is characters on paper. -->
    <div
      v-if="result.ok && result.text !== null"
      ref="stage"
      class="stage"
      :class="{ embedded: panel }"
    >
      <DocumentBody
        :key="result.resourceId"
        :source="result.text"
        :toolbar-target="panel ? '#' + toolbarId : undefined"
        :filename="result.name"
        :source-only="result.form !== 'markdown'"
        :page="page"
        :page-as="result.as"
      />
    </div>
    <!-- 🔴 D-032 · a kept picture or PDF, drawn by the one component that may: see its docblock. -->
    <KeptFileDrawing
      v-else-if="drawnFile"
      :class="{ 'fit-container': fillContainer }"
      :drawing="drawnFile"
      :finder="finderOffered"
    />
  </DocumentViewerFrame>
</template>

<style scoped src="../styles/disk-file-action.css"></style>

<style scoped>
.stage.embedded {
  min-width: 0;
  flex: 1;
  padding: 0;
}
.heading {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: var(--space-1);
}

details.heading {
  display: block;
  max-height: 30vh;
  overflow: auto;
}
summary.name {
  overflow: hidden;
  cursor: pointer;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.title {
  overflow: hidden;
  color: var(--text);
  font-size: var(--type-small);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.facts,
.from {
  display: flex;
  min-width: 0;
  margin: 0;
  flex-wrap: wrap;
  align-items: baseline;
  color: var(--muted);
  column-gap: var(--space-4);
  font-size: var(--type-caption);
}

.name {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
  /* ⚠️ D-032 · an agent's file name may hold direction overrides: kept to itself, never spilling. */
  unicode-bidi: isolate;
}

.id {
  overflow-wrap: anywhere;
  color: var(--faint);
  font: var(--type-caption) / 1.4 var(--font-mono);
}

.finder {
  --disk-file-action-size: var(--type-caption);

  flex: 0 0 auto;
  font-family: var(--font-sans);
}

.copy-path {
  display: inline-flex;
  flex: 0 0 auto;
}
</style>
