<script setup lang="ts">
import type { WorkGivenOutRow } from '../lib/work-given-out'
import { pressesTheLine } from '../lib/line-fold'
import WorkFacts from './WorkFacts.vue'
import MarkdownWords from './MarkdownWords.vue'

/**
 * One piece of given work: its label and title, who holds it, how it is going and when it is done.
 * The Work tab and the Tasks tab both draw this one. A press on it opens the conversation that holds
 * the work; where none can be opened it is no press at all.
 */
const props = defineProps<{
  row: WorkGivenOutRow
  /** The conversation the row is drawn in, for the links in its words. */
  conversation: string
  canOpen: boolean
  /** Two lines high in a long tree: the title on one line, and without what it is done by. */
  brief?: boolean
}>()
const emit = defineEmits<{ open: [conversation: string] }>()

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
        :compact="props.brief"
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
    <MarkdownWords
      v-if="props.row.definitionOfDone && !props.brief"
      class="condition"
      data-cy="work-row-done"
      lead="Done when:"
      :text="props.row.definitionOfDone"
      :session-id="props.conversation"
    />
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
.condition {
  margin: 0;
  color: var(--muted);
  font-size: var(--type-caption);
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
