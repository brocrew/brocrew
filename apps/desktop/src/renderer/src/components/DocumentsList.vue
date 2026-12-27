<script setup lang="ts">
/**
 * The Files tab: every document agents showed the person, the last changed first. In a search those
 * that say the words themselves come before those found only with their conversation's title.
 */
import { computed, inject, ref, watch } from 'vue'
import { libraryMatches, libraryWords } from '../../../shared/files-library'
import type { PersonDocument } from '../../../shared/person-documents'
import { usePersonDocuments } from '../composables/usePersonDocuments'
import { SHOWN_FILES } from '../lib/shown-files'
import { useSlashToSearch } from '../composables/useSlashToSearch'
import CardEmpty from './CardEmpty.vue'
import FileRows from './FileRows.vue'
import LoadingCards from './LoadingCards.vue'
import SearchBox from './SearchBox.vue'

const props = defineProps<{ active: boolean }>()

const files = usePersonDocuments()
const here = inject(SHOWN_FILES, null)
const all = computed(() => files?.documents.value ?? [])
const query = ref('')
const search = ref<HTMLInputElement | null>(null)
const shown = computed(() => {
  const words = libraryWords(query.value)
  const own: PersonDocument[] = []
  const byConversation: PersonDocument[] = []
  for (const one of all.value) {
    const itsWords = [one.title, one.about ?? '', one.name]
    if (libraryMatches(itsWords, words)) own.push(one)
    else if (libraryMatches([...itsWords, files?.from(one) ?? ''], words)) byConversation.push(one)
  }
  return [...own, ...byConversation]
})
function open(id: string): void {
  const file = all.value.find((one) => one.id === id)
  if (file) void here?.open(file)
}
const count = computed(() => {
  const total = `${all.value.length} ${all.value.length === 1 ? 'file' : 'files'}`
  return shown.value.length === all.value.length ? total : `${shown.value.length} of ${total}`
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
    <header v-if="all.length > 0" class="documents-head">
      <div class="line">
        <strong data-cy="documents-heading">From all conversations</strong>
        <span class="count" role="status" data-cy="documents-count">{{ count }}</span>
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
    <div v-if="shown.length > 0" class="documents-results">
      <FileRows
        class="documents-rows"
        collection="documents"
        :files="shown"
        :can-open="here?.canOpen ?? false"
        :failures="here?.failures"
        :opening="here?.opening"
        @open-document="open"
      />
    </div>
    <p v-else-if="all.length > 0" class="said" data-cy="documents-no-match">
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
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-5);
}
.line strong {
  font-size: var(--type-reading);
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
.documents-rows {
  max-width: none;
  margin: 0;
  gap: var(--space-5);
}
</style>
