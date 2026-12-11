<script setup lang="ts">
import { computed, ref } from 'vue'
import { useScheduledWork } from '../composables/useScheduledWork'
import { scheduledCaption, scheduledSections, type ScheduledSection } from '../lib/scheduled-list'
import ScheduleBar from './ScheduleBar.vue'

/**
 * Scheduled: every reminder and piece of scheduled work in the app, whoever set it. Upcoming rows
 * can be cancelled, and a reminder for the person stays under Due until they dismiss it.
 */
const work = useScheduledWork()
const sections = computed(() => scheduledSections(work.rows.value ?? []))
const caption = computed(() => scheduledCaption(sections.value))
const ACTION = { due: 'Dismiss', upcoming: 'Cancel', delivered: null } as const
const TITLE = { due: 'Due', upcoming: 'Upcoming', delivered: 'Delivered' } as const
const parts = computed(() =>
  (['due', 'upcoming', 'delivered'] as const)
    .map((key) => ({ key, entries: sections.value[key], action: ACTION[key], title: TITLE[key] }))
    .filter((part) => part.entries.length > 0),
)
const busy = ref(new Set<string>())

/** `id` is the entry's key, which the schedule bar hands to each row's action. */
async function act(section: ScheduledSection, id: string): Promise<void> {
  const entry = sections.value[section].find((one) => one.key === id)
  if (!entry) return
  const key = `${section}:${id}`
  busy.value = new Set(busy.value).add(key)
  try {
    if (entry.dueAt === null) await work.cancel(entry.row.id)
    else await work.dismiss(entry.row.id, entry.dueAt)
  } finally {
    const left = new Set(busy.value)
    left.delete(key)
    busy.value = left
  }
}
</script>

<template>
  <section
    class="scheduled-surface bb-conversation-ground"
    data-wired="true"
    data-cy="scheduled"
    data-chat-theme="light"
  >
    <header class="page-head">
      <h1 class="bb-page-title">Scheduled</h1>
      <span v-if="caption" class="caption" data-cy="scheduled-caption">{{ caption }}</span>
    </header>
    <div class="page-body">
      <p v-if="work.failed.value" class="state" data-cy="scheduled-not-read">
        Couldn't read the schedule.
      </p>
      <p v-else-if="work.rows.value?.length === 0" class="state" data-cy="scheduled-empty">
        Nothing scheduled.
      </p>
      <section
        v-for="part in parts"
        :key="part.key"
        class="part bb-card"
        data-cy="scheduled-section"
      >
        <h2 class="bb-label">{{ part.title }}</h2>
        <div :data-cy="`scheduled-${part.key}`">
          <ScheduleBar :own="{ section: part.key, entries: part.entries }" embedded>
            <template v-if="part.action" #action="{ id }">
              <button
                type="button"
                class="bb-button"
                :disabled="busy.has(`${part.key}:${id}`)"
                @click="act(part.key, id)"
              >
                {{ part.action }}
              </button>
            </template>
          </ScheduleBar>
        </div>
      </section>
    </div>
  </section>
</template>

<style scoped>
.scheduled-surface {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}

.page-head {
  display: flex;
  align-items: baseline;
  padding: var(--space-12) var(--space-12) 0;
  gap: var(--space-7);
}

.page-head h1 {
  margin: 0;
}

.caption {
  color: var(--muted);
  font-size: var(--type-body);
}

.page-body {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  padding: var(--space-9) var(--space-12);
  overflow-y: auto;
  gap: var(--space-8);
}

.part {
  max-width: 940px;
  padding: var(--space-7) var(--space-10);
}

.part h2 {
  margin: 0;
}

.state {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--type-small);
}
</style>
