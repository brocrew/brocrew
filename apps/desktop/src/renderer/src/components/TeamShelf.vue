<script setup lang="ts">
import ConversationRow from './ConversationRow.vue'
import type { DirectoryRow } from '../lib/team-roster'

/**
 * One agent's conversations on its Team card. A component of its own because a row is remembered
 * (`v-memo`) only in a list that is not inside another list.
 */
const props = defineProps<{
  /** A row that did not change is the same object, and is not drawn again. */
  rows: readonly DirectoryRow[]
  agent: string
  slug: string
}>()
const emit = defineEmits<{ open: [conversation: string] }>()
</script>

<template>
  <ol
    class="team-conversations"
    :aria-label="`Conversations of ${props.agent}`"
    :data-cy="`team-shelf-${props.slug}`"
  >
    <li
      v-for="row in props.rows"
      v-memo="[row]"
      :key="row.conversation"
      class="team-conversation"
      :data-cy="`team-conversation-${row.conversation}`"
    >
      <ConversationRow
        form="compact"
        id-prefix="team-shelf"
        :row="{
          id: row.conversation,
          facets: null,
          plateLabel: row.title,
          head: 'plain',
          title: row.title,
          status: {
            server: row.server,
            word: row.word,
            detail: row.detail,
            tail: row.says ? [row.says] : [],
          },
        }"
      >
        <template #title>
          <button
            class="team-open"
            type="button"
            :title="row.hint"
            :aria-description="row.detail"
            :data-cy="`team-conversation-go-${row.conversation}`"
            @click="emit('open', row.conversation)"
          >
            {{ row.title }}
          </button>
        </template>
      </ConversationRow>
    </li>
  </ol>
</template>

<style scoped>
/* One short list: three rows show, the rest scroll. Each row is the shared one-line conversation
   row, its title the open control. */
.team-conversations {
  --team-row: 28px;
  max-height: calc(3 * var(--team-row));
  margin: var(--space-6) 0 0;
  padding: 0;
  border-top: var(--border-width) solid var(--paper-line);
  list-style: none;
  overflow-y: auto;
}
.team-conversation {
  display: flex;
  min-height: var(--team-row);
  align-items: center;
  border-bottom: var(--border-width) solid var(--paper-line);
}
.team-conversation:last-child {
  border-bottom: 0;
}
.team-conversation > :deep(.conversation-row) {
  width: 100%;
}
.team-open {
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  color: var(--paper-ink);
  cursor: pointer;
  font: inherit;
  font-size: var(--type-small);
  overflow: hidden;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.team-open:hover {
  text-decoration: underline;
}
</style>
