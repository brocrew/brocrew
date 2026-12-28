<script setup lang="ts">
import { ref, watch } from 'vue'
import { useClientApi } from '../client-provider/injection'
import { useWhoCalledWhom } from '../composables/useWhoCalledWhom'
import { workSearchQuery, type WorkSearchQuery } from '../../../shared/work-search'
import { WORK_SEARCH_WORDS } from '../../../shared/work-search-words'
import WorkSearchDialog from './WorkSearchDialog.vue'

/** The press that searches all work, and the search it opens. */
const props = defineProps<{ conversation: string }>()

const sessions = useClientApi().sessions
const cast = useWhoCalledWhom()
const searching = ref(false)
watch(
  () => props.conversation,
  () => (searching.value = false),
)
function search(query: WorkSearchQuery) {
  const parsed = workSearchQuery.safeParse(query)
  return parsed.success
    ? sessions.searchWork({ conversation: props.conversation, query: parsed.data })
    : Promise.resolve({ ok: false as const, reason: 'invalid' as const })
}
</script>

<template>
  <button type="button" class="search-action" data-cy="work-search-open" @click="searching = true">
    {{ WORK_SEARCH_WORDS.action }}
  </button>
  <WorkSearchDialog
    v-if="searching"
    :conversation="props.conversation"
    :can-open="cast.goTo.value !== null"
    :search="search"
    @close="searching = false"
    @open-work="
      (hit) => {
        searching = false
        cast.goTo.value?.(hit.owner.conversation, 'conversation')
      }
    "
  />
</template>

<style scoped>
.search-action {
  align-self: flex-end;
  padding: var(--space-2) var(--space-4);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-md);
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: var(--type-small);
  cursor: pointer;
}
</style>
