<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { scheduledRowWords, type ScheduledEntry } from '../lib/scheduled-list'
import ListDialogShell from './ListDialogShell.vue'
import MarkdownWords from './MarkdownWords.vue'
import NoteBox from './NoteBox.vue'
import OverlayHost from './OverlayHost.vue'

/** Asks before a schedule is cancelled, naming it, and takes why if the person wants to say. */
const props = defineProps<{
  /** The upcoming row as it was when Cancel was pressed. */
  asked: ScheduledEntry
  /** The same row as it stands now; `undefined` once it is no longer upcoming. */
  entry: ScheduledEntry | undefined
  now: number
  busy: boolean
}>()
const emit = defineEmits<{ confirm: [reason: string]; close: [] }>()
const titleId = useId()
const reason = ref('')
const what = computed(() => (props.asked.row.kind === 'work' ? 'work' : 'reminder'))
const words = computed(() => scheduledRowWords(props.entry ?? props.asked, 'upcoming', props.now))
</script>

<template>
  <OverlayHost :label="`Cancel this ${what}?`" @close="emit('close')">
    <ListDialogShell
      :title-id="titleId"
      close-label="Keep it"
      close-cy="cancel-schedule-close"
      data-cy="cancel-schedule"
      @close="emit('close')"
    >
      <template #title>Cancel this {{ what }}?</template>
      <div class="cancel-body">
        <p class="named">{{ words.title }}</p>
        <p class="bb-muted">
          <MarkdownWords class="from-to" compact :text="words.fromTo" /> · {{ words.meta
          }}{{ words.after }}
        </p>
        <NoteBox
          v-if="props.entry"
          v-model="reason"
          hint="Tell the agent why (optional)"
          data-cy="cancel-schedule-reason"
        />
        <p v-else role="status">It has already run.</p>
        <div class="cancel-actions">
          <button
            type="button"
            class="bb-button"
            data-cy="cancel-schedule-keep"
            @click="emit('close')"
          >
            {{ props.entry ? 'Keep it' : 'Close' }}
          </button>
          <button
            v-if="props.entry"
            type="button"
            class="bb-button danger"
            :disabled="props.busy"
            data-cy="cancel-schedule-confirm"
            @click="emit('confirm', reason)"
          >
            Cancel {{ what }}
          </button>
        </div>
      </div>
    </ListDialogShell>
  </OverlayHost>
</template>

<style scoped>
.cancel-body {
  display: flex;
  flex-direction: column;
  padding: var(--dialog-padding);
  overflow: auto;
  gap: var(--space-6);
}

.cancel-body p {
  margin: 0;
}

.named {
  color: var(--text);
  font-weight: var(--fw-semibold);
  overflow-wrap: anywhere;
}

.from-to {
  display: inline;
}

.cancel-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-4);
}
</style>
