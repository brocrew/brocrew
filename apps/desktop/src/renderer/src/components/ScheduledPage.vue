<script setup lang="ts">
import { computed, ref } from 'vue'
import { useMinuteClock } from '../composables/useMinuteClock'
import { useScheduledWork } from '../composables/useScheduledWork'
import { moveHorizontalTab } from '../lib/tab-stops'
import {
  scheduledCaption,
  scheduledRowWords,
  scheduledSections,
  type ScheduledEntry,
  type ScheduledSection,
} from '../lib/scheduled-list'
import MarkdownWords from './MarkdownWords.vue'
import NoteBox from './NoteBox.vue'
import NoteButton from './NoteButton.vue'
import OverlayHost from './OverlayHost.vue'
import ScheduledJobDialog from './ScheduledJobDialog.vue'
import SheetEntry from './SheetEntry.vue'

/**
 * Scheduled: every reminder and piece of scheduled work in the app, whoever set it. One tab holds
 * what is due and upcoming, the other what was delivered. Upcoming rows can be cancelled, and a
 * reminder for the person stays under Due until they dismiss it.
 */
const work = useScheduledWork()
const now = useMinuteClock()
const sections = computed(() => scheduledSections(work.rows.value ?? []))
const caption = computed(() => scheduledCaption(sections.value))
const ACTION = { due: 'Dismiss', upcoming: 'Cancel', delivered: null } as const
const TITLE = { due: 'Due', upcoming: 'Upcoming', delivered: 'Delivered' } as const
const TABS = [
  { key: 'open', name: 'Due and upcoming', sections: ['due', 'upcoming'] },
  { key: 'delivered', name: 'Delivered', sections: ['delivered'] },
] as const
const tab = ref<(typeof TABS)[number]['key']>('open')
const shown = computed(() => TABS.find((one) => one.key === tab.value)!)
const parts = computed(() =>
  shown.value.sections
    .map((key) => ({ key, entries: sections.value[key], action: ACTION[key], title: TITLE[key] }))
    .filter((part) => part.entries.length > 0),
)
const EMPTY = { open: 'Nothing due or upcoming.', delivered: 'Nothing delivered yet.' } as const

/** Delivered is long, so it opens with a few rows and "Show more" adds more. */
const FIRST_DELIVERED = 5
const MORE_DELIVERED = 10
const deliveredShown = ref(FIRST_DELIVERED)
function rowsOf(key: ScheduledSection, entries: readonly ScheduledEntry[]) {
  const listed = key === 'delivered' ? entries.slice(0, deliveredShown.value) : entries
  return listed.map((entry) => ({ entry, words: scheduledRowWords(entry, key, now.value) }))
}

const busy = ref(new Set<string>())
/** Why a schedule is cancelled, as typed; a box folded away keeps its words. */
const notes = ref(new Map<string, string>())
const noting = ref(new Set<string>())
function openNote(id: string, open: boolean): void {
  if (open) noting.value.add(id)
  else noting.value.delete(id)
}
const opened = ref<{ entry: ScheduledEntry; section: ScheduledSection } | null>(null)

async function act(section: ScheduledSection, entry: ScheduledEntry): Promise<void> {
  const key = `${section}:${entry.key}`
  busy.value = new Set(busy.value).add(key)
  try {
    if (entry.dueAt === null) await work.cancel(entry.row.id, notes.value.get(entry.row.id) ?? '')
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
      <template v-else-if="work.rows.value">
        <nav class="bb-tabs" role="tablist" aria-label="Scheduled">
          <button
            v-for="(one, index) in TABS"
            :key="one.key"
            type="button"
            role="tab"
            class="bb-tab"
            :aria-selected="tab === one.key"
            :tabindex="tab === one.key ? 0 : -1"
            :data-cy="`scheduled-tab-${one.key}`"
            @click="tab = one.key"
            @keydown="moveHorizontalTab($event, index)"
          >
            {{ one.name }}
          </button>
        </nav>
        <p v-if="parts.length === 0" class="state" data-cy="scheduled-tab-empty">
          {{ EMPTY[tab] }}
        </p>
        <section
          v-for="part in parts"
          :key="part.key"
          class="part bb-card"
          data-cy="scheduled-section"
        >
          <h2 class="bb-label">{{ part.title }}</h2>
          <ol class="rows" :data-cy="`scheduled-${part.key}`">
            <SheetEntry
              v-for="{ entry, words } in rowsOf(part.key, part.entries)"
              :key="entry.key"
              :title="words.title"
              :badge="words.work ? 'Work' : ''"
              :meta="words.meta"
              :data-cy="`scheduled-row-${entry.key}`"
              @toggle="opened = { entry, section: part.key }"
            >
              <template #line>
                <MarkdownWords class="from-to" compact :text="words.fromTo" />{{ words.after }}
              </template>
              <template v-if="part.action" #end>
                <button
                  type="button"
                  class="bb-button"
                  :disabled="busy.has(`${part.key}:${entry.key}`)"
                  @click="act(part.key, entry)"
                >
                  {{ part.action }}
                </button>
                <NoteButton
                  v-if="part.key === 'upcoming'"
                  class="bb-button bb-button--quiet"
                  :open="noting.has(entry.row.id)"
                  :data-cy="`scheduled-add-note-${entry.key}`"
                  @update:open="openNote(entry.row.id, $event)"
                />
              </template>
              <template v-if="part.key === 'upcoming' && noting.has(entry.row.id)" #below>
                <NoteBox
                  hint="Why are you cancelling it? (optional)"
                  :model-value="notes.get(entry.row.id) ?? ''"
                  :data-cy="`scheduled-note-${entry.key}`"
                  @update:model-value="notes.set(entry.row.id, $event)"
                />
              </template>
            </SheetEntry>
          </ol>
          <button
            v-if="part.key === 'delivered' && part.entries.length > deliveredShown"
            type="button"
            class="bb-button bb-button--quiet more"
            data-cy="scheduled-more"
            @click="deliveredShown += MORE_DELIVERED"
          >
            Show more
          </button>
        </section>
      </template>
    </div>
    <OverlayHost
      v-if="opened"
      :label="opened.entry.row.kind === 'work' ? 'Scheduled work' : 'Reminder'"
      @close="opened = null"
    >
      <ScheduledJobDialog :own="opened" :now="now" @close="opened = null" />
    </OverlayHost>
  </section>
</template>

<style scoped>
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

.page-body > * {
  flex: none;
}

.bb-tabs,
.part {
  max-width: 940px;
}

.part {
  padding: var(--space-7) var(--space-10);
}

.part h2 {
  margin: 0 0 var(--space-2);
}

.rows {
  margin: 0;
  padding: 0;
  list-style: none;
}

.from-to {
  display: inline;
}

.more {
  margin-top: var(--space-4);
}

.state {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--type-small);
}
</style>
