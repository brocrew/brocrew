<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { DesktopAttentionTarget } from '../../../shared/desktop-attention'
import { useMinuteClock } from '../composables/useMinuteClock'
import { useScheduledWork } from '../composables/useScheduledWork'
import TabStrip from './TabStrip.vue'
import { scheduledCaption, scheduledRowWords } from '../lib/scheduled-list'
import {
  scheduledSections,
  type ScheduledEntry,
  type ScheduledSection,
} from '../../../shared/scheduled-sections'
import CancelScheduleDialog from './CancelScheduleDialog.vue'
import MarkdownWords from './MarkdownWords.vue'
import OverlayHost from './OverlayHost.vue'
import ScheduledJobDialog from './ScheduledJobDialog.vue'
import SheetEntry from './SheetEntry.vue'

/**
 * Scheduled: every reminder and piece of scheduled work in the app, whoever set it. One tab holds
 * what is due and upcoming, the other what was delivered. Upcoming rows can be cancelled, and a
 * reminder for the person stays under Due until they dismiss it.
 */
const props = defineProps<{ nativeDestination?: readonly DesktopAttentionTarget[] }>()
const emit = defineEmits<{ nativeDestinationOpened: []; nativeDestinationMissed: [] }>()
const work = useScheduledWork()
const now = useMinuteClock()
const sections = computed(() => scheduledSections(work.rows.value ?? []))
const caption = computed(() => scheduledCaption(sections.value))
const ACTION = { due: 'Dismiss', upcoming: 'Cancel', delivered: null } as const
const TITLE = { due: 'Due', upcoming: 'Upcoming', delivered: 'Delivered' } as const
const TABS = [
  { id: 'open', label: 'Due and upcoming', sections: ['due', 'upcoming'] },
  { id: 'delivered', label: 'Delivered', sections: ['delivered'] },
] as const
const tab = ref<(typeof TABS)[number]['id']>('open')
const shown = computed(() => TABS.find((one) => one.id === tab.value)!)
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
const opened = ref<{ entry: ScheduledEntry; section: ScheduledSection } | null>(null)
function openDueDestination(): void {
  const targets = props.nativeDestination?.filter((target) => target.kind === 'reminder') ?? []
  if (targets.length === 0) return
  const entry = targets.flatMap((target) =>
    sections.value.due.filter(({ row, dueAt }) => row.id === target.id && dueAt === target.dueAt),
  )[0]
  if (entry === undefined) {
    emit('nativeDestinationMissed')
    return
  }
  tab.value = 'open'
  opened.value = { entry, section: 'due' }
  emit('nativeDestinationOpened')
}
watch(
  () => props.nativeDestination,
  async (targets) => {
    if (!targets?.some((target) => target.kind === 'reminder')) return
    const current = await work.refresh()
    if (current && props.nativeDestination === targets) openDueDestination()
  },
  { immediate: true },
)
watch(work.rows, () => openDueDestination())
/** The upcoming row whose Cancel was pressed, until the question is answered. */
const cancelling = ref<ScheduledEntry | null>(null)
const cancellingNow = computed(() =>
  sections.value.upcoming.find((one) => one.row.id === cancelling.value?.row.id),
)
const cancelFailed = ref(false)

async function marked(key: string, run: () => Promise<unknown>): Promise<void> {
  busy.value = new Set(busy.value).add(key)
  try {
    await run()
  } finally {
    const left = new Set(busy.value)
    left.delete(key)
    busy.value = left
  }
}

async function act(section: ScheduledSection, entry: ScheduledEntry): Promise<void> {
  if (entry.dueAt === null) {
    cancelling.value = entry
    cancelFailed.value = false
    return
  }
  const dueAt = entry.dueAt
  await marked(`${section}:${entry.key}`, () => work.dismiss(entry.row.id, dueAt))
}

async function cancel(entry: ScheduledEntry, reason: string): Promise<void> {
  cancelFailed.value = false
  await marked(`upcoming:${entry.key}`, async () => {
    const done = await work.cancel(entry.row.id, reason)
    // Another row's question may be open by now.
    if (cancelling.value !== entry) return
    if (done) cancelling.value = null
    else cancelFailed.value = true
  })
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
        <TabStrip
          v-model="tab"
          class="scheduled-tabs"
          :tabs="TABS"
          label="Scheduled"
          :tab-id="(one) => `scheduled-tab-${one}`"
          :panel-id="() => 'scheduled-panel'"
          cy="scheduled-tab-"
        />
        <div
          id="scheduled-panel"
          class="scheduled-panel"
          role="tabpanel"
          :aria-labelledby="`scheduled-tab-${tab}`"
        >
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
        </div>
      </template>
    </div>
    <CancelScheduleDialog
      v-if="cancelling"
      :key="cancelling.key"
      :asked="cancelling"
      :entry="cancellingNow"
      :now="now"
      :busy="busy.has(`upcoming:${cancelling.key}`)"
      :failed="cancelFailed"
      @confirm="cancel(cancelling, $event)"
      @close="cancelling = null"
    />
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

.scheduled-tabs,
.part {
  max-width: 940px;
}

.scheduled-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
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
