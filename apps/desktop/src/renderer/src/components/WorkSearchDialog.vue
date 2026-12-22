<script setup lang="ts">
import { vButtonKeys } from '../lib/button-keys'
import { TASK_STATES } from '../../../shared/task-contracts'
import type { TaskState } from '../../../shared/task-contracts'

import { onBeforeUnmount, onMounted, ref, useId, useTemplateRef, watch } from 'vue'

import { WORK_STATE_WORD } from '../../../shared/work-state-words'
import type { WorkSearchHit, WorkSearchQuery, WorkSearchResult } from '../../../shared/work-search'
import {
  WORK_SEARCH_PALETTE_REFUSAL_WORDS as WORK_SEARCH_REFUSAL_WORDS,
  WORK_SEARCH_PALETTE_WORDS as WORK_SEARCH_WORDS,
  workSearchPalettePage,
  type WorkSearchPalettePage,
} from '../lib/work-search-palette'
import ListDialogShell from './ListDialogShell.vue'
import MarkdownWords from './MarkdownWords.vue'
import OverlayHost from './OverlayHost.vue'

const props = defineProps<{
  conversation: string
  canOpen: boolean
  search: (query: WorkSearchQuery) => Promise<WorkSearchResult>
}>()
const emit = defineEmits<{ close: []; openWork: [hit: WorkSearchHit] }>()
const scope = ref<'mine' | 'this-conversation' | 'all'>('this-conversation')
const state = ref<TaskState | ''>('')
const words = ref('')
const result = ref<WorkSearchPalettePage | null>(null)
const failure = ref<string | null>(null)
const busy = ref(false)
let request = 0
const titleId = useId()
const formId = useId()
// The words are what a person came to type; after the dialog layer has taken its focus.
const field = useTemplateRef<HTMLInputElement>('field')
onMounted(() => setTimeout(() => field.value?.focus(), 0))

watch([() => props.conversation, scope, state, words], () => {
  request++
  result.value = null
  failure.value = null
  busy.value = false
})
onBeforeUnmount(() => {
  request++
})

async function runSearch(more = false): Promise<void> {
  if (busy.value) return
  const cursor = more ? result.value?.next_cursor : null
  if (more && !cursor) return
  const mine = ++request
  busy.value = true
  failure.value = null
  try {
    const answer = await props.search({
      scope: scope.value,
      ...(state.value === '' ? {} : { state: state.value }),
      words: words.value,
      limit: 20,
      ...(cursor ? { cursor } : {}),
    })
    if (mine !== request) return
    if (!answer.ok) {
      failure.value = WORK_SEARCH_REFUSAL_WORDS[answer.reason]
      return
    }
    result.value = workSearchPalettePage(answer.page, more ? result.value : null)
  } catch {
    if (mine === request) failure.value = WORK_SEARCH_REFUSAL_WORDS.unavailable
  } finally {
    if (mine === request) busy.value = false
  }
}
</script>

<template>
  <OverlayHost :label="WORK_SEARCH_WORDS.action" @close="emit('close')">
    <ListDialogShell
      class="work-search"
      :title-id="titleId"
      data-cy="work-search"
      @close="emit('close')"
    >
      <template #title>{{ WORK_SEARCH_WORDS.action }}</template>
      <template #search>
        <input
          ref="field"
          v-model="words"
          type="search"
          maxlength="200"
          :form="formId"
          :aria-label="WORK_SEARCH_WORDS.input"
          :placeholder="WORK_SEARCH_WORDS.input"
          data-cy="work-search-words"
        />
      </template>
      <template #controls>
        <form :id="formId" class="query" @submit.prevent="runSearch()">
          <select
            v-model="scope"
            class="list-sort"
            :aria-label="WORK_SEARCH_WORDS.action"
            data-cy="work-search-scope"
          >
            <option value="mine">{{ WORK_SEARCH_WORDS.mine }}</option>
            <option value="this-conversation">{{ WORK_SEARCH_WORDS.conversation }}</option>
            <option value="all">{{ WORK_SEARCH_WORDS.all }}</option>
          </select>
          <select
            v-model="state"
            class="list-sort"
            :aria-label="WORK_SEARCH_WORDS.states"
            data-cy="work-search-state"
          >
            <option value="">{{ WORK_SEARCH_WORDS.states }}</option>
            <option v-for="one in TASK_STATES" :key="one" :value="one">
              {{ WORK_STATE_WORD[one] }}
            </option>
          </select>
          <button type="submit" class="bb-button" :disabled="busy" data-cy="work-search-submit">
            {{ WORK_SEARCH_WORDS.search }}
          </button>
        </form>
        <p v-if="failure !== null" class="list-count" role="alert" data-cy="work-search-failure">
          {{ failure }}
        </p>
      </template>
      <template v-if="result !== null" #results>
        <p v-if="result.hits.length === 0" class="list-empty" data-cy="work-search-empty">
          {{ WORK_SEARCH_WORDS.empty }}
        </p>
        <ol class="hits bb-plain-list" data-cy="work-search-hits">
          <li v-for="hit in result.hits" :key="hit.piece">
            <div
              v-bind="props.canOpen === false ? {} : { role: 'button', tabindex: 0 }"
              class="hit"
              :title="hit.title ?? hit.label"
              data-cy="work-search-hit"
              @click="props.canOpen !== false && emit('openWork', hit)"
              v-button-keys
            >
              <strong
                >{{ hit.label }}<template v-if="hit.clipped.title"> (clipped)</template></strong
              >
              <MarkdownWords
                v-if="hit.title"
                :text="hit.title"
                :session-id="hit.owner.conversation"
              />
              <span
                >{{
                  hit.state === null
                    ? `conversation: ${hit.conversation_state ?? 'unknown'}`
                    : WORK_STATE_WORD[hit.state]
                }}
                · {{ hit.owner.name ?? hit.owner.profile ?? 'an agent this app cannot name' }}</span
              >
              <MarkdownWords
                v-if="hit.definition_of_done"
                lead="Done when:"
                :text="hit.definition_of_done"
                :session-id="hit.owner.conversation"
              />
              <div v-if="hit.status">
                <MarkdownWords
                  lead="Status:"
                  :text="hit.status"
                  :session-id="hit.owner.conversation"
                /><span v-if="hit.clipped.status"> (clipped)</span>
              </div>
              <div v-if="hit.result">
                <span>Result: {{ hit.result.outcome }}</span>
                <MarkdownWords
                  v-if="hit.result.summary"
                  :text="hit.result.summary"
                  :session-id="hit.owner.conversation"
                />
                <span v-if="hit.clipped.result"> (clipped)</span>
              </div>
            </div>
          </li>
        </ol>
        <p
          v-if="result.rows_unread > 0 || result.ledgers_skipped > 0"
          class="list-count"
          data-cy="work-search-unread"
        >
          {{ WORK_SEARCH_WORDS.unread }}
        </p>
        <p v-if="result.next_cursor !== null" class="list-count" data-cy="work-search-older">
          {{ WORK_SEARCH_WORDS.older }}
        </p>
        <button
          v-if="result.next_cursor !== null"
          type="button"
          class="bb-button"
          :disabled="busy"
          data-cy="work-search-more"
          @click="runSearch(true)"
        >
          {{ WORK_SEARCH_WORDS.more }}
        </button>
        <p class="list-count">{{ WORK_SEARCH_WORDS.changing }}</p>
      </template>
    </ListDialogShell>
  </OverlayHost>
</template>

<style scoped>
.work-search {
  --list-dialog-w: 48rem;
}
.query {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
}
.hit {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
  gap: var(--space-2);
  text-align: left;
  overflow-wrap: anywhere;
}
</style>
