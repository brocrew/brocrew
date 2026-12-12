<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  datedOwnNotes,
  ownNoteChanges,
  ownNoteTitle,
  splitOwnNotes,
  withOwnNote,
  type OwnNoteChange,
} from '../../../shared/own-note-entries'
import {
  ownNotesTextFits,
  type OwnNotesReading,
  type OwnNotesVersion,
} from '../../../shared/own-notes'
import { useClientApi } from '../client-provider/injection'
import { shortStamp } from '../lib/clock'
import MarkdownWords from './MarkdownWords.vue'
import SheetEntry from './SheetEntry.vue'
import SheetTab from './SheetTab.vue'

const props = defineProps<{ profileSlug: string; active: boolean }>()
const client = useClientApi()
const api = computed(() => client.sessions)
const reading = ref<OwnNotesReading | null>(null)
const loading = ref(false)
const unreadable = ref(false)
const error = ref<string | null>(null)
const busy = ref(false)
const view = ref<'notes' | 'history'>('notes')
const opened = ref<string | null>(null)
/** The note being written: `was` is its saved title and `from` its saved text. */
const draft = ref<{ was: string | null; from: string; title: string; text: string } | null>(null)
const confirming = ref<string | null>(null)
const versions = computed(() => reading.value?.versions ?? [])
const current = computed(() => versions.value[0] ?? null)
const book = computed(() => current.value?.text ?? '')
const notes = computed(() => datedOwnNotes(versions.value))
const changes = computed(() => ownNoteChanges(versions.value))
const savedText = (title: string) =>
  splitOwnNotes(book.value).find((note) => note.title === title)?.text ?? null
const changedElsewhere = computed(() => {
  const written = draft.value
  return written !== null && written.was !== null && savedText(written.was) !== written.from
})
const nextBook = computed(() => {
  const written = draft.value
  return written === null
    ? book.value
    : withOwnNote(
        book.value,
        ownNoteTitle(written.title),
        written.text,
        written.was ?? ownNoteTitle(written.title),
      )
})
const characters = computed(() => [...nextBook.value].length.toLocaleString('en-US'))
const problem = computed(() => {
  const written = draft.value
  if (written === null) return null
  const title = ownNoteTitle(written.title)
  if (notes.value.some((note) => note.title !== written.was && ownNoteTitle(note.title) === title))
    return 'A note already has this title.'
  if (!ownNotesTextFits(nextBook.value)) return 'All notes together are too long.'
  return null
})
const canSave = computed(() => {
  const written = draft.value
  return (
    written !== null &&
    !unreadable.value &&
    !busy.value &&
    !changedElsewhere.value &&
    problem.value === null &&
    written.title.trim() !== '' &&
    (written.title !== written.was || written.text !== written.from)
  )
})
let epoch = 0
let sequence = 0
let stopChanges: (() => void) | undefined
let seenThrough = 0
let seeing = new Set<number>()

/** A version counts as seen once the tab shows it with no draft open and the window is visible. */
function acknowledge(version: number, generation: number) {
  const apiAtRead = api.value
  if (
    generation !== epoch ||
    !apiAtRead ||
    !props.active ||
    draft.value !== null ||
    document.visibilityState !== 'visible' ||
    version === 0 ||
    version <= seenThrough ||
    [...seeing].some((pending) => pending >= version)
  )
    return
  const profileId = props.profileSlug
  const pending = seeing
  pending.add(version)
  void apiAtRead
    .markOwnNotesSeen({ profileId, throughVersion: version })
    .then((marked) => {
      if (generation === epoch && marked) seenThrough = Math.max(seenThrough, version)
    })
    .catch(() => {
      /* Keep the unread notice; a later reading can retry. */
    })
    .finally(() => {
      pending.delete(version)
    })
}
function adopt(answer: OwnNotesReading) {
  reading.value = answer
}
async function read() {
  if (!props.active) return
  const generation = epoch,
    request = ++sequence,
    profileId = props.profileSlug
  loading.value = reading.value === null
  try {
    const answer = await api.value?.agentOwnNotes({ profileId })
    if (generation !== epoch || request !== sequence) return
    if (answer == null || answer.profile !== profileId) throw new Error('Notes reading unavailable')
    unreadable.value = false
    adopt(answer)
    acknowledge(answer.versions[0]?.version ?? 0, generation)
  } catch {
    if (generation === epoch && request === sequence) unreadable.value = true
  } finally {
    if (generation === epoch && request === sequence) loading.value = false
  }
}
/** One write at a time, against the version on screen. */
async function change(
  run: (profileId: string, expectedVersion: number) => Promise<OwnNotesReading | null | undefined>,
  failure: string,
) {
  if (busy.value || unreadable.value || reading.value === null) return
  const generation = epoch,
    profileId = props.profileSlug
  sequence++
  busy.value = true
  error.value = null
  try {
    const result = await run(profileId, current.value?.version ?? 0)
    if (generation !== epoch) return
    if (result == null || result.profile !== profileId) throw new Error('Notes not saved')
    adopt(result)
    draft.value = null
    confirming.value = null
    acknowledge(current.value?.version ?? 0, generation)
  } catch {
    if (generation === epoch) {
      error.value = failure
      await read()
    }
  } finally {
    if (generation === epoch) busy.value = false
  }
}
function write(text: string, why: string) {
  return change(
    async (profileId, expectedVersion) =>
      api.value?.saveOwnNotes({ profileId, text, why, expectedVersion }),
    "Couldn't save. Try again.",
  )
}
async function save() {
  const written = draft.value
  if (!canSave.value || written === null) return
  const title = ownNoteTitle(written.title)
  await write(nextBook.value, `${written.was === null ? 'Added' : 'Edited'} “${title}”`)
  if (draft.value === null) opened.value = title
}
function remove(title: string) {
  return write(withOwnNote(book.value, title, null), `Removed “${title}”`)
}
/** The note as one change left it, or as it was before a removal. */
const restorable = (one: OwnNoteChange) => one.after ?? one.before ?? ''
function restore(one: OwnNoteChange) {
  const existing =
    notes.value.find((note) => note.title === one.title) ??
    notes.value.find((note) => ownNoteTitle(note.title) === ownNoteTitle(one.title))
  const title = existing?.title ?? one.title
  return write(withOwnNote(book.value, title, restorable(one)), `Restored “${one.title}”`)
}
function undo() {
  return change(
    async (profileId, expectedVersion) => api.value?.undoOwnNotes({ profileId, expectedVersion }),
    "Couldn't undo. Try again.",
  )
}
function edit(title: string) {
  const text = savedText(title) ?? ''
  error.value = null
  draft.value = { was: title, from: text, title, text }
}
function add() {
  error.value = null
  draft.value = { was: null, from: '', title: '', text: '' }
}
/** Closing the editor leaves the newest version on screen, so it counts as read. */
function cancel() {
  draft.value = null
  acknowledge(current.value?.version ?? 0, epoch)
}
function useTheirs() {
  const written = draft.value
  if (written?.was == null) return
  if (savedText(written.was) === null) draft.value = null
  else edit(written.was)
}
function keepMine() {
  const written = draft.value
  if (written?.was == null) return
  const theirs = savedText(written.was)
  draft.value = theirs === null ? { ...written, was: null, from: '' } : { ...written, from: theirs }
}
function toggle(key: string) {
  confirming.value = null
  opened.value = opened.value === key ? null : key
}
function showHistory(show: boolean) {
  confirming.value = null
  opened.value = null
  view.value = show ? 'history' : 'notes'
}
function author(version: OwnNotesVersion) {
  return version.by.who === 'a-person'
    ? 'You'
    : version.author?.name || version.author?.profile || props.profileSlug
}
const done = (one: OwnNoteChange) =>
  one.before === null ? 'added' : one.after === null ? 'removed' : 'changed'
const keyOf = (one: OwnNoteChange) => `${one.version.version} ${one.title}`
function visibleAgain() {
  if (props.active && document.visibilityState === 'visible')
    acknowledge(current.value?.version ?? 0, epoch)
}
watch(
  () => props.profileSlug,
  () => {
    epoch++
    sequence++
    seenThrough = 0
    seeing = new Set()
    reading.value = null
    draft.value = null
    confirming.value = null
    opened.value = null
    view.value = 'notes'
    unreadable.value = false
    error.value = null
    busy.value = false
    loading.value = false
    if (props.active) void read()
  },
)
watch(
  () => props.active,
  (active) => {
    if (active) void read()
  },
  { immediate: true },
)
onMounted(() => {
  stopChanges = api.value?.onChanged?.((changed) => {
    if (changed.what === 'agents' && props.active && !busy.value) void read()
  })
  document.addEventListener('visibilitychange', visibleAgain)
})
onBeforeUnmount(() => {
  epoch++
  sequence++
  stopChanges?.()
  document.removeEventListener('visibilitychange', visibleAgain)
})
</script>

<template>
  <SheetTab class="own-notes" data-cy="own-notes">
    <p v-if="loading" role="status">Reading…</p>
    <div v-if="unreadable" class="notice">
      <p role="alert" data-cy="own-notes-unreadable">Couldn't load notes.</p>
      <button type="button" @click="read">Try again</button>
    </div>
    <p v-if="error" role="alert" data-cy="own-notes-error">{{ error }}</p>
    <template v-if="reading !== null && draft">
      <div v-if="changedElsewhere" class="notice" data-cy="own-notes-changed">
        <p>This note changed elsewhere. Your draft is kept.</p>
        <pre>{{ savedText(draft.was ?? '') ?? 'Removed' }}</pre>
        <button type="button" :disabled="busy" @click="useTheirs">Use theirs</button>
        <button type="button" :disabled="busy" @click="keepMine">Keep mine</button>
      </div>
      <input
        v-model="draft.title"
        class="title"
        :disabled="busy"
        aria-label="Title"
        placeholder="Title"
        data-cy="own-notes-title"
      />
      <textarea
        v-model="draft.text"
        :disabled="busy"
        aria-label="Note"
        data-cy="own-notes-text"
      ></textarea>
      <p class="hint split">
        <span role="status">{{ problem }}</span>
        <span>All notes: {{ characters }} / 4,000</span>
      </p>
    </template>
    <template v-else-if="reading !== null && view === 'history'">
      <h3>Notes history</h3>
      <ul class="rows">
        <SheetEntry
          v-for="one in changes"
          :key="keyOf(one)"
          :title="`${author(one.version)} ${done(one)} “${one.title}”`"
          :meta="shortStamp(one.version.writtenAt)"
          :line="one.version.reason"
          :open="opened === keyOf(one)"
          :data-cy="`own-notes-version-${one.version.version}`"
          @toggle="toggle(keyOf(one))"
        >
          <p class="hint">{{ one.version.reason }}</p>
          <p class="label">Before</p>
          <pre>{{ one.before ?? 'No note' }}</pre>
          <p class="label">After</p>
          <pre>{{ one.after ?? 'No note' }}</pre>
          <template
            v-if="one.version === current || savedText(one.title) !== restorable(one)"
            #actions
          >
            <button
              v-if="one.version === current"
              type="button"
              :disabled="busy || unreadable"
              data-cy="own-notes-undo"
              @click="undo"
            >
              Undo this change
            </button>
            <template v-else-if="confirming === keyOf(one)">
              <span>Restore this note?</span>
              <button
                type="button"
                :disabled="busy || unreadable"
                data-cy="own-notes-restore-confirm"
                @click="restore(one)"
              >
                Restore
              </button>
              <button type="button" :disabled="busy" @click="confirming = null">Cancel</button>
            </template>
            <button
              v-else
              type="button"
              :disabled="busy || unreadable"
              data-cy="own-notes-restore"
              @click="confirming = keyOf(one)"
            >
              Restore
            </button>
          </template>
        </SheetEntry>
      </ul>
    </template>
    <template v-else-if="reading !== null">
      <p v-if="notes.length === 0" class="hint" data-cy="own-notes-empty">Nothing here yet.</p>
      <ul class="rows" v-else>
        <SheetEntry
          v-for="note in notes"
          :key="note.title"
          :title="note.title"
          :meta="`${author(note.version)} · ${shortStamp(note.version.writtenAt)}`"
          :line="note.text"
          :clamp="2"
          :open="opened === note.title"
          data-cy="own-note"
          @toggle="toggle(note.title)"
        >
          <MarkdownWords :text="note.text" />
          <template #actions>
            <template v-if="confirming === note.title">
              <span>Remove this note?</span>
              <button
                type="button"
                class="danger"
                :disabled="busy"
                data-cy="own-notes-remove-confirm"
                @click="remove(note.title)"
              >
                Remove
              </button>
              <button type="button" :disabled="busy" @click="confirming = null">Cancel</button>
            </template>
            <template v-else>
              <button
                type="button"
                :disabled="busy || unreadable"
                data-cy="own-notes-edit"
                @click="edit(note.title)"
              >
                Edit
              </button>
              <button
                type="button"
                :disabled="busy || unreadable"
                data-cy="own-notes-remove"
                @click="confirming = note.title"
              >
                Remove
              </button>
            </template>
          </template>
        </SheetEntry>
      </ul>
    </template>

    <template v-if="reading !== null" #actions>
      <template v-if="draft">
        <button type="button" :disabled="busy" data-cy="own-notes-cancel" @click="cancel">
          Cancel
        </button>
        <button
          type="button"
          class="primary"
          :disabled="!canSave"
          data-cy="own-notes-save"
          @click="save"
        >
          Save
        </button>
      </template>
      <button
        v-else-if="view === 'history'"
        type="button"
        class="start"
        @click="showHistory(false)"
      >
        ‹ Back
      </button>
      <template v-else>
        <button
          v-if="versions.length > 0"
          type="button"
          class="start"
          data-cy="own-notes-history"
          @click="showHistory(true)"
        >
          History
        </button>
        <button type="button" :disabled="unreadable" data-cy="own-notes-add" @click="add">
          Add note
        </button>
      </template>
    </template>
  </SheetTab>
</template>

<style scoped>
.title {
  font-weight: var(--fw-semibold);
}
</style>
