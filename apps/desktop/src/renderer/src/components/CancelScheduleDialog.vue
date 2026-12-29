<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import type { ScheduledEntry } from '../../../shared/scheduled-sections'
import { scheduledRowWords } from '../lib/scheduled-list'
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
  /** The last press did not cancel it. */
  failed: boolean
}>()
const emit = defineEmits<{ confirm: [reason: string]; close: [] }>()
const titleId = useId()
const reason = ref('')
const what = computed(() => (props.asked.row.kind === 'work' ? 'work' : 'reminder'))
/** Still there to cancel, or being cancelled by this press. */
const going = computed(() => props.entry !== undefined || props.busy)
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
          <MarkdownWords class="from-to" :text="words.fromTo" /> · {{ words.meta }}{{ words.after }}
        </p>
        <template v-if="going">
          <NoteBox
            v-model="reason"
            hint="Tell the agent why (optional)"
            data-cy="cancel-schedule-reason"
          />
          <p v-if="props.failed" role="alert">Couldn’t cancel it.</p>
        </template>
        <p v-else role="status">It’s no longer scheduled.</p>
        <div class="cancel-actions">
          <button
            type="button"
            class="bb-button"
            data-cy="cancel-schedule-keep"
            @click="emit('close')"
          >
            {{ going ? 'Keep it' : 'Close' }}
          </button>
          <button
            v-if="going"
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

.from-to,
.from-to :deep(.md-chat),
.from-to :deep(.md-chat p) {
  display: inline;
}

.cancel-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-4);
}
</style>
