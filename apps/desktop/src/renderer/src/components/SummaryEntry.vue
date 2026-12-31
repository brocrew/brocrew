<script setup lang="ts">
import { computed } from 'vue'
import { clockTime } from '../../../shared/clock'
import { fullTime } from '../lib/clock'
import type { TranscriptItem } from '../lib/transcript-message-contracts'
import { useLineFold } from '../lib/line-fold'
import { turnSummaryLine } from '../lib/summary-line'
import MarkdownWords from './MarkdownWords.vue'

const props = defineProps<{
  item: Extract<TranscriptItem, { kind: 'turnSummary' | 'commandSummary' }>
}>()
const text = computed(() =>
  props.item.kind === 'turnSummary' ? turnSummaryLine(props.item) : props.item.description,
)
const lead = computed(() =>
  props.item.kind === 'turnSummary' && props.item.status !== undefined
    ? `${props.item.status} ·`
    : undefined,
)
const { open, toggle, linePressed } = useLineFold()
</script>

<template>
  <div class="line-lane">
    <div
      class="summary line-card"
      :class="{ 'line-open': open }"
      @click="linePressed"
      :data-cy="item.kind === 'turnSummary' ? 'turn-summary' : 'command-summary'"
    >
      <button
        class="line-toggle"
        type="button"
        :aria-expanded="open"
        :aria-label="open ? 'Collapse summary' : 'Expand summary'"
        @click="toggle"
      >
        <svg class="icon bb-chevron" :class="{ open }" aria-hidden="true">
          <use href="#i-chevron" />
        </svg>
      </button>
      <svg class="icon line-icon" aria-hidden="true">
        <use :href="item.kind === 'turnSummary' ? '#i-check' : '#i-terminal'" />
      </svg>
      <MarkdownWords
        :compact="!open"
        class="line-words"
        data-cy="summary-words"
        :title="text"
        :lead="lead"
        :text="lead ? text.slice(lead.length + 1) : text"
      />
      <span
        v-if="item.at !== undefined"
        class="line-time"
        data-cy="summary-time"
        :title="fullTime(item.at)"
        >{{ clockTime(item.at) }}</span
      >
    </div>
  </div>
</template>

<style scoped src="./summary-notice-presentation.css"></style>
<style scoped>
.summary {
  width: 100%;
  margin: 0;
  text-align: left;
  cursor: pointer;
}
</style>
