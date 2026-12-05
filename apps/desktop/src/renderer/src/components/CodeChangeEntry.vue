<script setup lang="ts">
import { clockTime } from '../../../shared/clock'
import { fullTime } from '../lib/clock'
import { codeChangeLine } from '../lib/code-change-line'
import type { TranscriptItem } from '../lib/transcript-message-contracts'

defineProps<{ item: Extract<TranscriptItem, { kind: 'codeChange' }> }>()
</script>

<template>
  <div class="line-lane">
    <a
      class="line-card code-change"
      data-cy="code-change"
      :href="item.url"
      :title="item.url"
      target="_blank"
      rel="noopener noreferrer"
    >
      <svg class="icon line-icon" aria-hidden="true"><use href="#i-branch" /></svg>
      <span class="line-words" data-cy="code-change-words">{{ codeChangeLine(item) }}</span>
      <svg class="icon open-icon" aria-hidden="true"><use href="#i-open" /></svg>
      <span
        v-if="item.at !== undefined"
        class="line-time"
        data-cy="code-change-time"
        :title="fullTime(item.at)"
        >{{ clockTime(item.at) }}</span
      >
    </a>
  </div>
</template>

<style scoped src="./summary-notice-presentation.css"></style>
<style scoped>
.code-change {
  text-decoration: none;
}
.open-icon {
  width: 11px;
  height: 11px;
  flex: none;
  color: var(--muted);
}
</style>
