<!--
  🎨 **One row for the conversation's memory** (W7.128, card 434): a note kept in the memory store
  during a turn, memory files the agent cited with its reply, and the memory index the provider
  loaded at launch. Majid approved one look for all three (Hana's mockup, aligned with the message
  column), so they share this component and differ only in heading, provenance and contents.

  ⛔ **Whose fact it is stays on the row**: kept and loaded are what this app saw in the store;
  cited is what the provider reported. The provenance line says which, in the approved words.
  ⛔ **Cited paths are the agent's words**: shown, never resolved or opened, and given no store
  action. Kept and loaded open the existing Memory store panel, only where the surface can.
  ⚑ Every fact the record supplies is shown: size, unread or cut text, line ranges, and the counts
  of files not listed. Each kind keeps its own `data-cy` hooks.
-->
<script setup lang="ts">
import { computed } from 'vue'
import { clockTime } from '../../../shared/clock'
import { pathTail as basename } from '../../../shared/path-tail'
import { fullTime } from '../lib/clock'
import MarkdownWords from './MarkdownWords.vue'
import type {
  MemoryLoadedItem,
  MemoryNoteItem,
  MemoryRecallItem,
  TranscriptItem,
} from '../lib/transcript'

type MemoryItem = (MemoryNoteItem | MemoryRecallItem | MemoryLoadedItem) &
  Pick<TranscriptItem, 'at'>

const props = withDefaults(defineProps<{ item: MemoryItem; canOpenStore?: boolean }>(), {
  canOpenStore: false,
})
const emit = defineEmits<{ (event: 'openInstructions'): void }>()

const LOOK = {
  memoryNote: { hook: 'memory-note', heading: 'Kept memory', from: 'Seen in the memory store' },
  memoryRecall: {
    hook: 'memory-recall',
    heading: 'Cited memory',
    from: 'Reported with the reply',
  },
  memoryLoaded: {
    hook: 'memory-loaded',
    heading: 'Loaded memory index',
    from: 'Provider at launch · store seen by app',
  },
} as const
const look = computed(() => LOOK[props.item.kind])
// An unfinished note check cannot claim both folder listings: it says so instead of a heading,
// and keeps what it captured.
const unfinished = computed(
  () => props.item.kind === 'memoryNote' && props.item.check === 'unfinished',
)

const UNREAD_WORDS: Record<string, string> = {
  symlink: 'a link this row did not follow to a file',
  'dangling-link': 'a link with nothing at the other end',
  'not-a-regular-file': 'not a regular file',
  'too-large': 'larger than a note this row will carry',
  'not-utf8': 'not readable as text',
  unreadable: 'this app could not read it',
  absent: 'gone again before it could be read',
}

function bytesLabel(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`
}

function lines(entry: MemoryRecallItem['entries'][number]): string | null {
  if (entry.lineStart === undefined || entry.lineEnd === undefined) return null
  return entry.lineStart === entry.lineEnd
    ? `line ${entry.lineStart}`
    : `lines ${entry.lineStart}–${entry.lineEnd}`
}

const earlier = computed(() =>
  props.item.kind === 'memoryRecall'
    ? (props.item.threadIds?.length ?? 0) + (props.item.threadsDropped ?? 0)
    : 0,
)
</script>

<template>
  <div class="memory-row" :data-cy="look.hook">
    <div class="heading">
      <svg class="icon"><use href="#i-file" /></svg>
      <span v-if="unfinished" class="caption" data-cy="memory-note-incomplete"
        >Note check didn't finish</span
      >
      <strong v-else :data-cy="`${look.hook}-heading`">{{ look.heading }}</strong>
      <span class="time" :title="fullTime(props.item.at)">{{ clockTime(props.item.at) }}</span>
    </div>
    <p v-if="!unfinished" class="caption" :data-cy="`${look.hook}-provenance`">{{ look.from }}</p>

    <template v-if="props.item.kind === 'memoryNote'">
      <div v-for="note in props.item.notes" :key="note.path" class="file" data-cy="memory-note-row">
        <div class="name">
          <span>{{ basename(note.path) }}</span>
          <span v-if="note.bytes !== undefined" class="faint">{{ bytesLabel(note.bytes) }}</span>
        </div>
        <div class="path">{{ note.path }}</div>
        <pre v-if="note.text !== undefined" class="quote" data-cy="memory-note-text">{{
          note.text
        }}</pre>
        <p v-else class="absent" data-cy="memory-note-unread">
          Its text is not shown here —
          {{ UNREAD_WORDS[note.unread ?? 'unreadable'] ?? note.unread }}.
        </p>
        <p v-if="note.truncated" class="absent" data-cy="memory-note-truncated">
          Cut at the size limit — this much of it is shown here.
        </p>
      </div>
      <p v-if="props.item.dropped" class="absent" data-cy="memory-note-dropped">
        +{{ props.item.dropped }} more
      </p>
    </template>

    <template v-else-if="props.item.kind === 'memoryRecall'">
      <div
        v-for="(entry, index) in props.item.entries"
        :key="index"
        class="file"
        data-cy="memory-recall-row"
      >
        <div class="name">
          <span class="pick">{{ entry.path }}</span>
          <span v-if="lines(entry)" class="faint" data-cy="memory-recall-lines"
            >· {{ lines(entry) }}</span
          >
        </div>
        <MarkdownWords
          v-if="entry.note"
          class="quote"
          data-cy="memory-recall-note"
          :text="'“' + entry.note + '”'"
        />
      </div>
      <p v-if="props.item.dropped" class="aside" data-cy="memory-recall-dropped">
        {{ props.item.dropped }} more cited {{ props.item.dropped === 1 ? 'file' : 'files' }} not
        shown.
      </p>
      <p v-if="earlier > 0" class="aside" data-cy="memory-recall-earlier">
        Also cited {{ earlier }} earlier {{ earlier === 1 ? 'session' : 'sessions' }}; contents not
        read here.
      </p>
    </template>

    <div v-else class="file">
      <div class="name" data-cy="memory-loaded-name">
        {{ basename(props.item.index) || props.item.index }}
      </div>
      <div class="path" data-cy="memory-loaded-path">{{ props.item.index }}</div>
      <p v-if="props.item.beside > 0" class="aside" data-cy="memory-loaded-beside">
        {{ props.item.beside }} other {{ props.item.beside === 1 ? 'note' : 'notes' }} at launch
      </p>
    </div>

    <button
      v-if="props.canOpenStore && props.item.kind !== 'memoryRecall'"
      class="store"
      type="button"
      :data-cy="`${look.hook}-open-store`"
      @click="emit('openInstructions')"
    >
      Memory store
      <svg class="icon arrow"><use href="#i-arrow" /></svg>
    </button>
  </div>
</template>

<style scoped>
/* Heavier than a notice hairline, lighter than a card, and as wide as a message: the row is a
   durable fact about the conversation that asks for nothing. */
.memory-row {
  max-width: var(--measure-message);
  margin: var(--space-9) auto;
  padding: var(--space-5) 13px;
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-2xs);
  background: var(--wash-2);
}

.heading {
  display: flex;
  align-items: center;
  gap: var(--space-4);
}

.icon {
  width: 14px;
  height: 14px;
  flex: none;
  color: var(--muted);
}

.heading strong {
  color: var(--text-soft);
  font-size: var(--type-small);
  font-weight: var(--fw-bold);
}

.time {
  margin-left: auto;
  font-family: var(--font-mono);
}

.caption,
.path,
.faint,
.time {
  color: var(--faint);
  font-size: var(--type-caption);
}

.caption {
  margin: var(--space-3) 0 0;
  line-height: 1.5;
}

.heading .caption {
  margin: 0;
}

.file {
  margin-top: var(--space-5);
  color: var(--text-soft);
  font-family: var(--font-mono);
  font-size: var(--type-caption);
  overflow-wrap: anywhere;
}

.name {
  display: flex;
  align-items: baseline;
  gap: var(--space-4);
}

/* Selectable whole, like every path in this app: these exist to be pasted into a terminal. */
.path,
.pick {
  cursor: text;
  user-select: all;
}

/* Bounded: a note at the 4 KiB wire cap scrolls in place rather than pushing the conversation. */
.quote {
  display: block;
  max-height: 200px;
  margin: var(--space-3) 0 0;
  padding: var(--space-4);
  overflow: auto;
  border-left: var(--border-accent-width) solid var(--line-strong);
  background: var(--wash-1);
  color: var(--text-soft);
  font-family: var(--font-mono);
  font-size: var(--type-caption);
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.quote :deep(p) {
  margin: 0;
}

.aside {
  margin: var(--space-3) 0 0;
  color: var(--faint);
  font-family: var(--font-mono);
  font-size: var(--type-caption);
}

/* What the row is NOT showing, in the italic register a file it would not read gets elsewhere. */
.absent {
  margin: var(--space-3) 0 0;
  color: var(--waiting);
  font-family: var(--font-sans);
  font-size: var(--type-caption);
  font-style: italic;
  line-height: 1.5;
}

.store {
  display: inline-flex;
  align-items: center;
  gap: var(--space-3);
  margin-top: var(--space-5);
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-soft);
  cursor: pointer;
  font: inherit;
  font-size: var(--type-caption);
  text-decoration: underline;
}
</style>
