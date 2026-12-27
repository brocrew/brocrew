<script setup lang="ts">
import ConversationRow from './ConversationRow.vue'
import PieceMark from './PieceMark.vue'
import MarkdownWords from './MarkdownWords.vue'
import { computed } from 'vue'
import { accessibleName } from '../lib/agent-state'
import type { GraphNode } from '../lib/forest-graph'
import { OPEN_THE_CONVERSATION } from '../lib/taking-over'
import { showFilesOn, type FilesOnWork } from '../lib/files-kept'

/**
 * # ⚑ One conversation's card in the forest — `668`'s card, on its own since the forest is drawn by
 * Vue Flow (2026-09-30)
 *
 * ⚑ **The card `TeamForest` drew in each generation's grid, unchanged**: the plate, the bold name
 * beside a mono slug, the standing in words, where it is, a named absence where its parent was not
 * drawn, and the pieces it holds — the three newest, the earlier ones a press away. ⚑ Vue Flow draws
 * it as a node; `TeamForest` places it and holds which cards are opened out.
 *
 * ⛔ **Its own component so the server can render it** — Vue Flow draws nodes only in a browser, and
 * the dot census reads a card's markup off a server render.
 */
const props = defineProps<{
  node: GraphNode
  /** ⚑ The conversation a person is in — outlined. */
  here?: boolean
  /** ⚑ Its earlier pieces are opened out. */
  opened?: boolean
  /** Whether it counts the files on its root and its task lines: in the Graph tab, not on Team. */
  countsFiles?: boolean
}>()

const emit = defineEmits<{
  /** ⚑ Open out, or fold back, its earlier pieces. */
  toggle: []
  /** A file count, pressed: show the files on that work. */
  files: [on: FilesOnWork]
}>()

/**
 * What a screen reader is told for the card's press: which conversation, then whose and how it
 * stands. A group's press opens several, so it keeps the words it draws.
 */
const spoken = computed(() => {
  const { row, members } = props.node
  if (members || row.title === undefined) return undefined
  // Every mark its picture draws, and the card's own word where the picture doesn't say it.
  const picture = accessibleName({ ...row.facets, nameBeside: true })
  const word =
    row.says !== null && picture.toLowerCase().includes(row.says.toLowerCase()) ? null : row.says
  const facts = [row.title, row.name, picture, word, row.server, row.conversationRow?.whereSays]
  return [...new Set(facts.filter(Boolean))].join(', ')
})

const rootFiles = computed(() =>
  props.countsFiles ? props.node.row.conversationRow?.rootFiles : undefined,
)

/** ⚑ How many task lines a card shows before *N more*. */
const TASKS_SHOWN = 3

/**
 * ⚑ **The three NEWEST, with the earlier ones a press away** — `668`'s review: the fold lists a
 * conversation's tasks oldest first, and the first three were the oldest, so the one an agent is on
 * now was the one hidden.
 */
const shown = computed(() =>
  props.opened ? props.node.tasks : props.node.tasks.slice(-TASKS_SHOWN),
)
</script>

<template>
  <!-- ⚑ **The conversation's own row hook and facts, on the card itself** — so a server render of
       the card carries them as the page's drawing does. -->
  <!-- 🔴 **UI-005 · a press on a card is a press, never the start of a pan** (F043) — `nopan` and
       `nodrag`, Vue Flow's own words for it. ⚑ The card's press itself is Vue Flow's node click
       (`TeamForest`), so anywhere on the card presses it; ⛔ each control inside stops its own click
       there, so a count or *earlier* is not also a press on the card. -->
  <div
    class="card nopan nodrag"
    :class="{ current: props.here }"
    :data-cy="`forest-row-${props.node.row.key}`"
    data-kind="a-conversation"
    :data-depth="props.node.row.depth"
    :data-generation="props.node.generation"
    :data-conversation="props.node.row.conversation"
    :data-parent="props.node.parent ?? ''"
    :data-current="props.here"
  >
    <!-- ⚑ **D-017b · one press on every conversation node**: it opens in its full
       view, whatever it is doing. ⚑ **UI-005** — a button still, so a keyboard reaches it, and its
       click, like any on the card, is the node's (`TeamForest`'s `@node-click`). -->
    <button
      type="button"
      class="head"
      data-cy="forest-open"
      :aria-label="spoken"
      :title="props.node.members ? 'Show conversations' : OPEN_THE_CONVERSATION"
      :aria-expanded="props.node.members ? props.opened : undefined"
    >
      <ConversationRow
        plate="row"
        id-prefix="forest"
        :row="{
          id: props.node.row.key,
          facets: props.node.row.facets,
          plateLabel: props.node.row.name,
          head: 'plain',
          title: props.node.row.name,
          status: {
            profile: props.node.row.server ? null : props.node.row.identity,
            server: props.node.row.server,
            word: props.node.row.says,
            elsewhere: props.node.row.conversationRow?.whereSays ?? null,
          },
        }"
        :cy="{
          title: 'forest-name',
          profile: 'forest-slug',
          word: 'forest-says',
          elsewhere: 'forest-here',
        }"
      />
    </button>
    <!-- ⚠️ **The standing in WORDS** — the one place the forest says its holder's
       wait, since a plate never draws one (`645`); the task lines below it carry no
       dot since `668`, and `a-dot-says-one-thing.render.test.ts` §3 pins both. -->
    <span v-if="rootFiles" class="state">
      <button
        type="button"
        class="files"
        data-cy="forest-root-files"
        :data-piece="rootFiles.piece"
        :title="showFilesOn(rootFiles.count, rootFiles.label)"
        :aria-label="showFilesOn(rootFiles.count, rootFiles.label)"
        @click.stop="emit('files', { id: rootFiles.piece, label: rootFiles.label, title: null })"
      >
        <svg class="icon" aria-hidden="true"><use href="#i-file" /></svg>{{ rootFiles.count }}
      </button>
    </span>
    <span v-if="props.node.row.conversationRow?.context" class="absent" data-cy="forest-context">
      {{
        props.node.row.conversationRow.context === 'limit'
          ? 'Outside newest 500 · parent'
          : 'Outside window · parent'
      }}
    </span>
    <!-- 🔴 **A named absence, never a missing parent** — `641` §1.1. -->
    <span
      v-if="props.node.row.conversationRow?.parentNotDrawn"
      class="absent"
      data-cy="forest-parent-not-drawn"
      >Started by a conversation this reading did not draw</span
    >

    <!-- ⚑ **The tasks this conversation holds** — `631`'s task line, on the node. -->
    <!-- ⚑ **The earlier tasks, a press away** — above the three newest, where they
       fall in the order the tasks were given. -->
    <button
      v-if="props.node.tasks.length > TASKS_SHOWN"
      type="button"
      class="more"
      data-cy="forest-more"
      :aria-expanded="props.opened"
      @click.stop="emit('toggle')"
    >
      {{ props.opened ? 'Fewer' : `${props.node.tasks.length - TASKS_SHOWN} earlier` }}
    </button>
    <ul v-if="props.node.tasks.length" class="tasks">
      <li
        v-for="task in shown"
        :key="task.key"
        class="task-row"
        :data-cy="`forest-row-${task.key}`"
        data-kind="a-task"
        :data-depth="task.depth"
        :data-conversation="task.conversation"
      >
        <div class="task" data-cy="forest-task" :title="task.taskRow?.said">
          <span class="tnum" data-cy="forest-task-number">{{ task.taskRow?.reading.heading }}</span>
          <PieceMark class="mark" data-cy="forest-task-mark" :piece="task.taskRow" />
          <MarkdownWords
            compact
            class="said"
            data-cy="forest-task-said"
            :text="task.taskRow?.said ?? ''"
            :session-id="task.conversation"
          />
          <!-- The line itself stays words: only the count is a press. -->
          <button
            v-if="props.countsFiles && task.taskRow?.files"
            type="button"
            class="files"
            data-cy="forest-task-files"
            :data-piece="task.taskRow.piece"
            :title="showFilesOn(task.taskRow.files, task.taskRow.reading.heading)"
            :aria-label="showFilesOn(task.taskRow.files, task.taskRow.reading.heading)"
            @click.stop="
              emit('files', {
                id: task.taskRow.piece,
                label: task.taskRow.reading.heading,
                title: task.taskRow.said,
              })
            "
          >
            <svg class="icon" aria-hidden="true"><use href="#i-file" /></svg
            >{{ task.taskRow.files }}
          </button>
        </div>
        <span v-if="task.taskRow?.giverNotDrawn" class="absent" data-cy="forest-giver-not-drawn"
          >Given by a conversation this reading did not draw</span
        >
      </li>
    </ul>
  </div>
</template>

<style scoped>
.card {
  display: flex;
  width: 100%;
  min-width: 0;
  flex-direction: column;
  padding: var(--space-4) var(--space-5);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-md);
  background: var(--panel);
  gap: var(--space-2);
}

.head {
  display: flex;
  min-width: 0;
  align-items: center;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  gap: var(--space-3);
  text-align: left;
}

button.head {
  cursor: pointer;
}

button.head:hover :deep(.rail-copy strong) {
  text-decoration: underline;
}

.state {
  display: flex;
  flex-wrap: wrap;
  color: var(--muted);
  font-size: var(--type-caption);
  gap: var(--space-3);
}

.tasks {
  display: flex;
  margin: var(--space-2) 0 0;
  flex-direction: column;
  padding: var(--space-2) 0 0;
  border-top: var(--border-width) solid var(--line);
  gap: var(--space-1);
  list-style: none;
}

.task-row {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.task {
  display: flex;
  min-width: 0;
  flex: 1 1 auto;
  align-items: center;
  gap: var(--space-2);
}

.tnum {
  flex: 0 0 auto;
  color: var(--text);
  font-size: var(--type-caption);
  font-weight: var(--fw-bold);
}

.mark {
  flex: 0 0 auto;
  color: var(--muted);
  font-size: var(--type-caption);
}

/* ⚠️ **One line and then an ellipsis** — the whole title is on the line's own `title`, and this
   component carries a row in the clipped-text ledger for it. */
.said {
  overflow: hidden;
  min-width: 0;
  flex: 1 1 auto;
  color: var(--muted);
  font-size: var(--type-caption);
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ⚑ **UI-002 · a piece's file count** — small, quiet, and a press; it never gives way to the title. */
.files {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  padding: 0 var(--space-2);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-pill);
  background: none;
  color: var(--muted);
  cursor: pointer;
  font: inherit;
  font-size: var(--type-caption);
  gap: var(--space-1);
}

.files:hover {
  border-color: var(--accent);
  color: var(--text);
}

.files .icon {
  width: 9px;
  height: 9px;
}

.absent {
  color: var(--faint);
  font-size: var(--type-caption);
  font-style: italic;
}

.more {
  align-self: flex-start;
  padding: 0;
  border: 0;
  background: none;
  color: var(--muted);
  cursor: pointer;
  font: inherit;
  font-size: var(--type-caption);
  text-decoration: underline;
}

/* ⚑ **The conversation a person is in**, outlined in the accent. */
.card.current {
  border-color: var(--accent);
  box-shadow: var(--accent-glow-weak);
}
</style>
