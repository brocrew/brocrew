<script setup lang="ts">
import { computed } from 'vue'
import type { AgentIdentity } from '../../../shared/runtime-ipc'
import type { TaskLevel, TaskTree } from '../composables/useTaskTree'
import { rowsUnreadSays } from '../lib/rows-unread'
import { givenWorkRow } from '../lib/work-given-out'
import GivenWorkRow from './GivenWorkRow.vue'
import LoadingCards from './LoadingCards.vue'

/** One level of the tree of given work, and under each open branch the next one. */
defineOptions({ name: 'TaskBranch' })
const props = defineProps<{
  tree: TaskTree
  /** The level's key in the tree: a piece, or the tree's first level. */
  of: string
  /** What the level belongs to, for the names of its presses; empty for the first level. */
  under: string
  depth: number
  conversation: string
  identities: readonly AgentIdentity[] | null
  now: number
  canOpen: boolean
}>()
const emit = defineEmits<{ open: [conversation: string] }>()

/** From here on a level steps in only a little, so a deep tree stays within its page. */
const FULL_STEPS = 6

const level = computed<TaskLevel | undefined>(() => props.tree.levels.value.get(props.of))
const drawn = (rows: TaskLevel['open']['rows']) =>
  rows.map((row) => ({
    row: givenWorkRow(row, { identities: props.identities, now: props.now }),
    under: row.under,
  }))
const open = computed(() => drawn(level.value?.open.rows ?? []))
const ended = computed(() => drawn(level.value?.ended?.rows ?? []))
const isOpen = (piece: string) => props.tree.isOpen(piece)
const endedWords = computed(() => {
  const counts = level.value?.counts
  if (!counts) return ''
  return `${counts.unread > 0 ? 'At least ' : ''}${String(counts.ended)} closed`
})
const missed = computed(() => rowsUnreadSays(level.value?.counts.unread ?? 0))
const LISTS = ['open', 'ended'] as const
</script>

<template>
  <LoadingCards v-if="!level" :count="1" />
  <ol v-else class="level" :class="{ close: props.depth > FULL_STEPS }" :data-level="props.of">
    <template v-for="list in LISTS" :key="list">
      <li v-if="list === 'ended' && level.counts.ended > 0" class="ended">
        <button
          type="button"
          class="fold"
          data-cy="task-tree-ended"
          data-tree-stop
          :aria-expanded="level.ended !== null"
          :aria-label="props.under ? `${endedWords} under ${props.under}` : endedWords"
          @click="props.tree.toggleEnded(props.of)"
        >
          <span class="arrow">
            <svg class="icon bb-chevron" :class="{ open: level.ended !== null }" aria-hidden="true">
              <use href="#i-chevron" />
            </svg>
          </span>
          {{ endedWords }}
        </button>
      </li>
      <li
        v-for="one in list === 'open' ? open : ended"
        :key="one.row.piece"
        :class="list"
        :data-cy="`task-tree-row-${one.row.piece}`"
      >
        <button
          v-if="one.under > 0"
          type="button"
          class="arrow at-row"
          data-cy="task-tree-arrow"
          data-tree-stop
          :aria-expanded="isOpen(one.row.piece)"
          :aria-label="`Tasks given out for ${one.row.heading}`"
          @click="props.tree.toggle(one.row.piece)"
        >
          <svg class="icon bb-chevron" :class="{ open: isOpen(one.row.piece) }" aria-hidden="true">
            <use href="#i-chevron" />
          </svg>
        </button>
        <GivenWorkRow
          :row="one.row"
          :conversation="props.conversation"
          :can-open="props.canOpen && one.row.holder !== props.conversation"
          brief
          @open="emit('open', $event)"
        />
        <TaskBranch
          v-if="isOpen(one.row.piece)"
          :tree="props.tree"
          :of="one.row.piece"
          :under="one.row.heading"
          :depth="props.depth + 1"
          :conversation="props.conversation"
          :identities="props.identities"
          :now="props.now"
          :can-open="props.canOpen"
          @open="emit('open', $event)"
        />
      </li>
      <li v-if="level[list]?.next" class="more">
        <button
          type="button"
          class="bb-link"
          :data-cy="`task-tree-more-${list}`"
          data-tree-stop
          @click="props.tree.more(props.of, list)"
        >
          Show more
        </button>
      </li>
    </template>
    <li v-if="missed" class="more" data-cy="task-tree-unread">{{ missed }}</li>
    <li v-if="level.failed" class="more" role="status" data-cy="task-tree-failed">
      Couldn’t read these tasks.
      <button type="button" class="bb-link" data-tree-stop @click="props.tree.retry(props.of)">
        Try again
      </button>
    </li>
  </ol>
</template>

<style scoped>
.level {
  /* Where a row's arrow and its line meet the row, from the row's top. */
  --meet: 28px;
  display: flex;
  min-width: 0;
  flex-direction: column;
  margin: 0;
  padding: 0;
  gap: var(--space-5);
  list-style: none;
}
.level .level {
  padding-top: var(--space-5);
}
.level.close {
  margin-inline-start: calc(4px - var(--task-step));
}
li {
  position: relative;
  min-width: 0;
  padding-inline-start: var(--task-step);
}
/* The line from the row above to this one, and its turn to the row. */
li.open::before {
  position: absolute;
  top: calc(-1 * var(--space-5));
  left: var(--line-at);
  width: calc(var(--task-step) - var(--line-at));
  height: calc(var(--meet) + var(--space-5));
  border-bottom: var(--border-width) solid var(--line-strong);
  border-left: var(--border-width) solid var(--line-strong);
  content: '';
}
li.open:last-child::before {
  border-bottom-left-radius: var(--radius-sm);
}
/* …and on, past what is open below this row, to the next one. */
li.open:not(:last-child)::after {
  position: absolute;
  top: var(--meet);
  bottom: calc(-1 * var(--space-5));
  left: var(--line-at);
  border-left: var(--border-width) solid var(--line-strong);
  content: '';
}
/* The first level hangs on nothing, and its rows not on each other. */
.level[data-level=''] > li.open::before,
.level[data-level=''] > li.open::after {
  content: none;
}
.arrow {
  display: inline-grid;
  width: var(--task-arrow);
  height: var(--task-arrow);
  flex: none;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--text);
  place-items: center;
}
.arrow .icon {
  z-index: 1;
  width: var(--icon-sm);
  height: var(--icon-sm);
  padding: 3px;
  border-radius: var(--radius-sm);
  background: var(--panel);
  box-sizing: content-box;
}
.at-row {
  position: absolute;
  z-index: 1;
  top: calc(var(--meet) - var(--task-arrow) / 2);
  left: calc(var(--line-at) - var(--task-arrow) / 2);
  cursor: pointer;
}
.fold {
  display: inline-flex;
  align-items: center;
  margin-inline-start: calc(var(--line-at) - var(--task-arrow) / 2 - var(--task-step));
  padding: 0;
  column-gap: calc(var(--task-step) - var(--line-at) - var(--task-arrow) / 2);
  border: 0;
  background: none;
  color: var(--text-soft);
  cursor: pointer;
  font: inherit;
  font-size: var(--type-small);
}
.arrow:hover,
.fold:hover {
  color: var(--accent-text);
}
.more {
  color: var(--muted);
  font-size: var(--type-small);
}
</style>
