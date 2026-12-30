<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useClientApi } from '../client-provider/injection'
import { WORK_SEARCH_WORDS } from '../../../shared/work-search-words'
import { useWhoCalledWhom } from '../composables/useWhoCalledWhom'
import WorkingTogether from './WorkingTogether.vue'
import CardEmpty from './CardEmpty.vue'
import WorkSearchDialog from './WorkSearchDialog.vue'
import { workSearchQuery, type WorkSearchQuery } from '../../../shared/work-search'
import type { AgentIdentity, ProviderCapabilityMap } from '../../../shared/runtime-ipc'
import { WORK_DOUBT_WORDS, type WorkGivenOutView } from '../lib/work-given-out'
import { ROWS_UNREAD_LEAD } from '../lib/rows-unread'
import WorkFacts from './WorkFacts.vue'
import MarkdownWords from './MarkdownWords.vue'

const props = defineProps<{
  /** The conversation this drawer is showing — what the reading is checked against. */
  conversation: string
  /** ⚑ `null` until the first read for this conversation lands. */
  view: WorkGivenOutView | null
  capabilities?: ProviderCapabilityMap | null
  /** ⚑ `null` until the identities read lands — a cold window names every row by its slug. */
  identities: readonly AgentIdentity[] | null
}>()

const sessions = useClientApi().sessions
const searchOpen = ref(false)
const cast = useWhoCalledWhom()
watch(
  () => props.conversation,
  () => {
    searchOpen.value = false
  },
)
function searchWork(query: WorkSearchQuery) {
  const parsed = workSearchQuery.safeParse(query)
  return parsed.success
    ? sessions.searchWork({ conversation: props.conversation, query: parsed.data })
    : Promise.resolve({ ok: false as const, reason: 'invalid' as const })
}

const assigned = computed(
  () => new Map(props.view?.rows.map((row) => [row.heading, row.said] as const)),
)
</script>

<template>
  <section class="work" data-cy="session-work">
    <header class="work-head">
      <h3>Given out</h3>
      <span v-if="view?.openCount" data-cy="work-open-count">{{ view.openCount }} open</span>
      <button
        type="button"
        class="search-action"
        data-cy="work-search-open"
        @click="searchOpen = true"
      >
        {{ WORK_SEARCH_WORDS.action }}
      </button>
    </header>
    <WorkSearchDialog
      v-if="searchOpen"
      :conversation="props.conversation"
      :can-open="cast.goTo.value !== null"
      :search="searchWork"
      @close="searchOpen = false"
      @open-work="
        (hit) => {
          searchOpen = false
          cast.goTo.value?.(hit.owner.conversation)
        }
      "
    />

    <template v-if="view">
      <ol
        v-if="view.rows.length"
        class="rows bb-plain-list bb-plain-list--wide"
        data-cy="work-rows"
      >
        <li
          v-for="row in view.rows"
          :key="row.piece"
          class="row bb-raised-item"
          :data-cy="`work-row-${row.piece}`"
        >
          <div class="head">
            <strong class="heading">{{ row.heading }}</strong>
            <MarkdownWords
              v-if="row.said"
              class="said"
              :title="row.said"
              data-cy="work-row-said"
              :text="row.said"
              :session-id="props.conversation"
            />
            <!-- ⚑ **`agentName`'s answer, resolved from the identity the STORE carried** — so a
                 conversation created since this window mounted is named by its own slug rather
                 than by nothing (`472` F3). -->
            <span class="who" data-cy="work-row-who">{{ row.who }}</span>
            <span class="given" data-cy="work-row-given">{{ row.given }}</span>
          </div>
          <!-- ⛔ **The one line every surface draws for this fact** — see `WorkFacts.vue`. -->
          <WorkFacts :reading="row" />
          <MarkdownWords
            v-if="row.definitionOfDone"
            class="condition"
            data-cy="work-row-done"
            lead="Done when:"
            :text="row.definitionOfDone"
            :session-id="props.conversation"
          />
        </li>
      </ol>

      <CardEmpty
        v-if="view.empty"
        icon="#i-list"
        :says="view.empty"
        hint="Work given to other agents shows here."
        data-cy="work-empty"
      />

      <!-- ⛔ **The list may not be current, and the tab says WHICH of the two reasons** (434). -->
      <p v-if="view.doubt" class="bb-note-box" data-cy="work-doubt">
        <strong>This list may not be current</strong>
        {{ WORK_DOUBT_WORDS[view.doubt] }}
      </p>

      <!-- ⛔ **Once for the tab and never per row**: it counts LEDGER rows, and an unread ledger row
           usually folds into no row at all, so this number and the rows above do not add up. -->
      <!-- 🔴 **678 · F-R18 — the one sentence** (`rows-unread.ts`). ⚠️ It said *"This list is short …
           work this conversation gave out may be missing from it"*; since `671` the count also
           covers a row a drawn piece's STATE was composed from. -->
      <p v-if="view.short" class="bb-note-box" data-cy="work-short">
        <strong>{{ ROWS_UNREAD_LEAD }}</strong>
        {{ view.short }}
      </p>

      <!-- 🔴 **How old this is** — said only for rows kept after a read that did not answer:
           an answered list is read again on every move of its work, so it is the current one. -->
      <p v-if="view.asOf" class="covers" data-cy="work-age">Last updated {{ view.asOf }}</p>
    </template>
    <WorkingTogether
      :reading="cast.reading.value"
      :conversation="conversation"
      :identities="identities"
      :assigned="assigned"
      :can-open="cast.goTo.value !== null"
      :capabilities="capabilities ?? null"
      @open-conversation="(id) => cast.goTo.value?.(id)"
    />
  </section>
</template>

<style scoped>
.search-action {
  margin-left: auto;
  padding: var(--space-2) var(--space-4);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-md);
  background: var(--panel);
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
.work {
  container: agent-card / inline-size;
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  padding: var(--space-6);
  gap: var(--space-5);
  overflow-y: auto;
}

.work-head {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  color: var(--muted);
  font-size: var(--type-small);
}

.work-head h3 {
  margin: 0;
  color: var(--muted);
  font-size: var(--type-caption);
  line-height: 1.5;
}

.head {
  display: flex;
  margin: 0;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--space-4);
}

.heading {
  /* ⚑ **718** — a heading with no place to break wraps anywhere, rather than being one word wider
     than the column the row wraps inside. */
  min-width: 0;
  color: var(--text);
  font-size: var(--type-caption);
  font-weight: var(--fw-bold);
  overflow-wrap: anywhere;
}

.who {
  color: var(--text-soft);
  font-size: var(--type-caption);
}

/* The age sits to the right of everything else on the line, the way every meta row in this app
   puts its clock. */
.given {
  margin-left: auto;
  color: var(--faint);
  font-size: var(--type-caption);
}

/* The work's first line. One line, clipped — the whole of it is on the `title`, and the row is a
   record rather than a document. */
.said {
  min-width: 0;
  flex: 1 1 120px;
  overflow: hidden;
  margin: 0;
  color: var(--text);
  font-size: var(--type-caption);
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.condition {
  margin: 0;
  color: var(--muted);
  font-size: var(--type-caption);
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.covers {
  margin: 0;
  color: var(--faint);
  font-size: var(--type-caption);
  line-height: 1.5;
}
</style>
