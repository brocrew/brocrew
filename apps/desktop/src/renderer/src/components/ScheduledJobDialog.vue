<script setup lang="ts">
import { computed, useId } from 'vue'
import { scheduleLine } from '../lib/scheduled-work'
import { fromAndTo, heldWords, repeatWords, scheduledTimeOf } from '../lib/scheduled-list'
import type { ScheduledEntry, ScheduledSection } from '../../../shared/scheduled-sections'
import {
  scheduledPromptText,
  scheduledNotStartedWords,
  scheduledRecordedTimeWords,
  type TimedScheduledJob,
} from '../lib/scheduled-job-details'
import ListDialogShell from './ListDialogShell.vue'

/** A provider's job (`job`), or a row of BroCrew's own schedule (`own`). */
const props = defineProps<{
  job?: TimedScheduledJob
  own?: { entry: ScheduledEntry; section: ScheduledSection }
  now: number
}>()
const emit = defineEmits<{ close: [] }>()
const titleId = useId()
const NO_JOB: TimedScheduledJob = { id: '' }
const job = computed(() => props.job ?? NO_JOB)
const line = computed(() => scheduleLine(job.value))
const input = computed(() => job.value.run?.input ?? job.value.prompt)
const prompt = computed(() => scheduledPromptText(input.value))
const when = computed(() => scheduledRecordedTimeWords(job.value, props.now))
const notStarted = computed(() => scheduledNotStartedWords(job.value))

const own = computed(() => {
  if (!props.own) return null
  const { entry, section } = props.own
  const { row } = entry
  const time = scheduledTimeOf(entry, section, props.now)
  const { from, to } = fromAndTo(row)
  const held = heldWords(row)
  return {
    title: row.kind === 'work' ? 'Scheduled work' : 'Reminder',
    when: ['coming' in time ? time.coming : time.passed, repeatWords(row)]
      .filter(Boolean)
      .join(' · '),
    text: scheduledPromptText(row.text.trim() === '' ? row.title : row.text),
    note: `From ${from} to ${to}.${held === null ? '' : ` ${held.charAt(0).toUpperCase()}${held.slice(1)}.`}`,
  }
})
</script>

<template>
  <ListDialogShell
    v-if="own"
    :title-id="titleId"
    close-label="Close"
    close-cy="close-scheduled-job"
    data-cy="scheduled-job-dialog"
    @close="emit('close')"
  >
    <template #title>{{ own.title }}</template>
    <div class="job-body">
      <p class="job-facts" data-cy="scheduled-job-time">{{ own.when }}</p>
      <div class="bb-reader job-prompt" data-cy="scheduled-job-prompt">{{ own.text }}</div>
      <p class="bb-caption bb-muted" data-cy="scheduled-job-copy-note">{{ own.note }}</p>
    </div>
  </ListDialogShell>
  <ListDialogShell
    v-else
    :title-id="titleId"
    close-label="Close scheduled job"
    close-cy="close-scheduled-job"
    data-cy="scheduled-job-dialog"
    @close="emit('close')"
  >
    <template #title>Scheduled job</template>
    <div class="job-body">
      <p v-if="notStarted" class="bb-caption bb-muted" data-cy="scheduled-job-not-started">
        {{ notStarted.detail }}
      </p>
      <p v-if="when || line.repeat" class="job-facts" data-cy="scheduled-job-time">
        {{ when }}<template v-if="when && line.repeat"> · </template>{{ line.repeat }}
      </p>
      <p v-if="line.when" class="job-facts">
        Provider’s schedule:
        <code data-cy="scheduled-job-expression">{{ line.when.full }}</code>
      </p>
      <p v-else-if="line.fallback" class="job-facts" data-cy="scheduled-job-id">
        {{ line.fallback.full }}
      </p>
      <template v-if="prompt !== null">
        <div class="bb-reader job-prompt" data-cy="scheduled-job-prompt">{{ prompt }}</div>
        <p
          v-if="prompt.trim() === ''"
          class="bb-caption bb-muted"
          data-cy="scheduled-job-blank-prompt"
        >
          The prompt is empty.
        </p>
        <p class="bb-caption bb-muted" data-cy="scheduled-job-copy-note">
          Provider’s copy. It may have been shortened.
        </p>
      </template>
      <p v-else class="bb-caption bb-muted" data-cy="scheduled-job-missing-prompt">
        The provider has not supplied this job’s prompt yet.
      </p>
    </div>
  </ListDialogShell>
</template>

<style scoped>
.list-dialog {
  --list-dialog-w: var(--dialog-w);
}

.job-body {
  display: grid;
  min-height: 0;
  padding: var(--dialog-padding);
  overflow: auto;
  gap: var(--space-4);
}

.job-facts {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--type-small);
  overflow-wrap: anywhere;
}

.job-prompt {
  margin: 0;
  color: var(--text-soft);
  font: var(--type-small) / var(--leading-reading) var(--font-mono);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
