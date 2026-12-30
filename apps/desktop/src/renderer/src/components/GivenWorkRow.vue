<script setup lang="ts">
import type { WorkGivenOutRow } from '../lib/work-given-out'
import { pressesTheLine } from '../lib/line-fold'
import { useCutWords } from '../composables/useCutWords'
import WorkFacts from './WorkFacts.vue'
import MarkdownWords from './MarkdownWords.vue'

/**
 * One piece of given work: its label and title, who holds it, how it is going and when it is done.
 * A press on it opens the conversation that holds the work; where none can be opened it is no press
 * at all.
 */
const props = defineProps<{
  row: WorkGivenOutRow
  /** The conversation the row is drawn in, for the links in its words. */
  conversation: string
  canOpen: boolean
}>()
const emit = defineEmits<{ open: [conversation: string] }>()
const { open: conditionOpen, cut: conditionCut, words: conditionWords } = useCutWords()

function pressed(event: MouseEvent): void {
  if (props.canOpen && pressesTheLine(event)) emit('open', props.row.holder)
}
</script>

<template>
  <div class="row bb-raised-item" :class="{ pressable: props.canOpen }" @click="pressed">
    <div class="head">
      <button
        v-if="props.canOpen"
        type="button"
        class="heading"
        data-cy="work-row-open"
        :aria-label="`${props.row.heading}: open ${props.row.who}’s conversation`"
        @click="emit('open', props.row.holder)"
      >
        {{ props.row.heading }}
      </button>
      <strong v-else class="heading">{{ props.row.heading }}</strong>
      <MarkdownWords
        v-if="props.row.said"
        compact
        class="said"
        :title="props.row.said"
        data-cy="work-row-said"
        :text="props.row.said"
        :session-id="props.conversation"
      />
      <span class="who" data-cy="work-row-who">{{ props.row.who }}</span>
      <span class="given" data-cy="work-row-given">{{ props.row.given }}</span>
    </div>
    <WorkFacts :reading="props.row" />
    <div v-if="props.row.definitionOfDone" class="condition">
      <div
        :key="props.row.definitionOfDone"
        :ref="conditionWords"
        class="words"
        :class="{ open: conditionOpen }"
        data-cy="work-row-done"
      >
        <MarkdownWords
          lead="Done when:"
          :text="props.row.definitionOfDone"
          :session-id="props.conversation"
        />
      </div>
      <button
        v-if="conditionCut"
        type="button"
        class="bb-link more"
        :aria-expanded="conditionOpen"
        :aria-label="`${conditionOpen ? 'Show less' : 'Show more'}: ${props.row.heading}`"
        data-cy="work-row-done-more"
        @click="conditionOpen = !conditionOpen"
      >
        {{ conditionOpen ? 'Show less' : 'Show more' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.pressable {
  cursor: pointer;
}
.pressable:hover {
  border-color: var(--line-strong);
}
.head {
  display: flex;
  margin: 0;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--space-4);
}
/* A heading with no place to break wraps anywhere, so it is never wider than its row. */
.heading {
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  color: var(--text);
  font-family: inherit;
  font-size: var(--type-caption);
  font-weight: var(--fw-bold);
  line-height: inherit;
  overflow-wrap: anywhere;
  text-align: start;
  text-rendering: inherit;
}
button.heading {
  cursor: pointer;
}
.who {
  color: var(--text-soft);
  font-size: var(--type-caption);
}
.given {
  margin-left: auto;
  color: var(--faint);
  font-size: var(--type-caption);
}
/* Clipped where it is one line: the whole of it is on the title. */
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
/* Two lines. "Show more" lies over the end of the second, so it takes no height, and the words keep
   their width while they are measured. Open, it stands below them. */
.condition {
  position: relative;
  color: var(--muted);
  font-size: var(--type-caption);
  line-height: 1.5;
}
.words {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.words.open {
  display: block;
}
/* The browser counts lines of text only, not a table's rows or a block that scrolls. Until it is
   opened, both run on as text. */
.words:not(.open) :deep(.md-chat :is(pre, table, thead, tbody, tr, th, td)) {
  display: inline;
  border: 0;
  padding-block: 0;
  white-space: normal;
}
.more {
  padding: 0;
  font-size: inherit;
  line-height: inherit;
}
.words:not(.open) + .more {
  position: absolute;
  right: 0;
  bottom: 0;
  padding-inline-start: var(--space-8);
  background: linear-gradient(to right, transparent, var(--panel-2) var(--space-7));
}
</style>
