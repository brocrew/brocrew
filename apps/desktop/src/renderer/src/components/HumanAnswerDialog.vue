<script setup lang="ts">
import { useId } from 'vue'
import type { HumanTurnAnswer } from '../../../shared/human-answer-contracts'

import ListDialogShell from './ListDialogShell.vue'
import MarkdownWords from './MarkdownWords.vue'
import OverlayHost from './OverlayHost.vue'

defineProps<{
  answer: HumanTurnAnswer
  /** The conversation the words came from: a path in them resolves against it, as in its transcript. */
  sessionId?: string
  /** The files this conversation was handed, as its transcript draws them. */
  documents?: readonly string[]
}>()
defineEmits<{ close: []; openDocument: [resourceId: string] }>()
const titleId = useId()
</script>

<template>
  <OverlayHost label="Answer to you" @close="$emit('close')">
    <ListDialogShell
      class="answer-dialog"
      :title-id="titleId"
      data-cy="human-answer-dialog"
      @close="$emit('close')"
    >
      <template #title>Answer to you</template>
      <div class="answer-scroll">
        <h3>You asked</h3>
        <MarkdownWords
          data-cy="human-answer-prompt"
          :text="answer.prompt"
          :session-id="sessionId"
          :documents="documents"
          @open-document="(resourceId) => $emit('openDocument', resourceId)"
        />
        <h3>Final answer</h3>
        <MarkdownWords
          data-cy="human-answer-final"
          :text="answer.final?.text ?? ''"
          own-words
          :session-id="sessionId"
          :documents="documents"
          @open-document="(resourceId) => $emit('openDocument', resourceId)"
        />
      </div>
    </ListDialogShell>
  </OverlayHost>
</template>

<style scoped>
.answer-dialog {
  --list-dialog-w: 760px;
}
h3 {
  font-size: var(--type-small);
  margin: 24px 0 12px;
  color: var(--text);
}
.answer-scroll {
  min-height: 0;
  padding: 0 var(--dialog-padding) var(--dialog-padding);
  overflow: auto;
  overflow-wrap: anywhere;
  color: var(--text-soft);
}
</style>
