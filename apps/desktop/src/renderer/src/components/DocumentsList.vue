<script setup lang="ts">
/**
 * The documents agents showed the person, in every conversation or in the one chosen, the last
 * changed first. In a search those that say the words themselves come before those found only with
 * their conversation's title.
 */
import { computed, inject, ref, watch } from 'vue'
import { libraryMatches, libraryWords } from '../../../shared/files-library'
import type { PersonDocument } from '../../../shared/person-documents'
import { usePersonDocuments } from '../composables/usePersonDocuments'
import { useFilesVisit } from '../composables/useFilesVisit'
import type { FileMark } from '../composables/useFilesAttention'
import { SHOWN_FILES } from '../lib/shown-files'
import { useSlashToSearch } from '../composables/useSlashToSearch'
import CardEmpty from './CardEmpty.vue'
import DocumentsFrom from './DocumentsFrom.vue'
import FileRows from './FileRows.vue'
import FilesOrder from './FilesOrder.vue'
import LoadingCards from './LoadingCards.vue'
import SearchBox from './SearchBox.vue'

const props = defineProps<{ active: boolean }>()

const files = usePersonDocuments()
const here = inject(SHOWN_FILES, null)
const all = computed(() => files?.documents.value ?? [])
useFilesVisit(
  () => props.active && files?.documents.value != null,
  (interacted) => files?.attention.seen(interacted),
)
/** The one conversation whose files are listed; null for every one. */
const from = ref<string | null>(null)
const marks = computed(() => {
  const marked = new Map<string, FileMark>()
  for (const file of all.value) {
    const mark = files?.attention.mark(file)
    if (mark !== undefined) marked.set(file.id, mark)
  }
  return marked
})
const listed = computed(() =>
  from.value === null ? all.value : (files?.shownIn(from.value) ?? []),
)
// One that was deleted or archived is listed no more. Its files may only be away for a while.
watch(
  () => from.value !== null && files?.addressed(from.value) === null,
  (gone) => {
    if (gone) from.value = null
  },
)
const results = ref<HTMLElement | null>(null)
watch(from, () => results.value?.scrollTo({ top: 0 }), { flush: 'post' })
const query = ref('')
const search = ref<HTMLInputElement | null>(null)
const shown = computed(() => {
  const words = libraryWords(query.value)
  const own: PersonDocument[] = []
  const byConversation: PersonDocument[] = []
  for (const one of listed.value) {
    const itsWords = [one.title, one.about ?? '', one.name]
    if (libraryMatches(itsWords, words)) own.push(one)
    else if (
      one.conversations.some((id) =>
        libraryMatches([...itsWords, files?.conversationTitle(id) ?? ''], words),
      )
    ) {
      byConversation.push(one)
    }
  }
  const matching = [...own, ...byConversation]
  if (marks.value.size === 0 || files?.order.value !== 'changed') return matching
  const marked: PersonDocument[] = []
  const rest: PersonDocument[] = []
  for (const file of matching) (marks.value.has(file.id) ? marked : rest).push(file)
  return [...marked, ...rest]
})
function open(id: string): void {
  const file = all.value.find((one) => one.id === id)
  if (file) void here?.open(file)
}
const count = computed(() => {
  const total = `${listed.value.length} ${listed.value.length === 1 ? 'file' : 'files'}`
  return shown.value.length === listed.value.length ? total : `${shown.value.length} of ${total}`
})
watch(
  () => props.active,
  (active) => {
    if (active) void files?.refresh()
  },
)
useSlashToSearch(
  () => props.active,
  () => search.value,
)
</script>

<template>
  <section class="documents-list" data-cy="documents-list">
    <header v-if="all.length > 0 || from !== null" class="documents-head">
      <div class="line">
        <DocumentsFrom v-model="from" />
        <span class="count" role="status" data-cy="documents-count">{{ count }}</span>
        <FilesOrder />
      </div>
      <SearchBox>
        <input
          ref="search"
          v-model="query"
          type="search"
          placeholder="Search files…"
          aria-label="Search files"
          data-cy="documents-search"
        />
      </SearchBox>
    </header>
    <p v-if="files?.failed.value" class="said" role="status" data-cy="documents-failed">
      Couldn't read your files.
      <button type="button" data-cy="documents-retry" @click="files.refresh()">Retry</button>
    </p>
    <div v-if="shown.length > 0" ref="results" class="documents-results">
      <FileRows
        class="documents-rows"
        collection="documents"
        :files="shown"
        :marks="marks"
        :can-open="here?.canOpen ?? false"
        :failures="here?.failures"
        :opening="here?.opening"
        @open-document="open"
      />
    </div>
    <p v-else-if="all.length > 0 || from !== null" class="said" data-cy="documents-no-match">
      No file matches. Files sent with a question are in its conversation.
    </p>
    <div v-else-if="!files?.failed.value" class="documents-results">
      <CardEmpty
        v-if="files?.documents.value"
        icon="#i-file"
        says="No files for you in this workspace yet."
        hint="Ask an agent to make a page for you."
        data-cy="documents-empty"
      />
      <LoadingCards v-else :count="3" data-cy="documents-loading" />
    </div>
  </section>
</template>

<style scoped>
.documents-list {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  color: var(--text);
}
.documents-head {
  display: grid;
  flex: none;
  padding: var(--space-8);
  border-bottom: var(--border-width) solid var(--line);
  gap: var(--space-5);
}
.line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--type-reading);
  gap: var(--space-5);
}
.count {
  flex: none;
  margin-inline-start: auto;
}
.count,
.said {
  color: var(--muted);
  font-size: var(--type-small);
}
.said {
  margin: 0;
  padding: var(--space-8);
}
.said button {
  margin-left: var(--space-4);
}
.documents-results {
  min-height: 0;
  flex: 1;
  padding: var(--space-8);
  overflow: auto;
  scrollbar-gutter: stable;
}
/* A list may be thousands of files long: a row out of sight takes its room without being laid out. */
.documents-rows :deep(.file-row) {
  content-visibility: auto;
  contain-intrinsic-block-size: auto 95px;
}
.documents-rows {
  max-width: none;
  margin: 0;
  gap: var(--space-5);
}
</style>
