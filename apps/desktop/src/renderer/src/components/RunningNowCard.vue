<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { panelRuns, type PanelRun, type OpenPanelRun } from '../lib/panel-runs'
import type { TranscriptState, PlanItem } from '../lib/transcript'
import { droppedNote } from '../lib/background-work'
import { usePersistentChoice } from '../composables/usePersistentToggle'
import CardSection from './CardSection.vue'
import CardEmpty from './CardEmpty.vue'
import PanelRunRow from './PanelRunRow.vue'
import PastRunsDialog from './PastRunsDialog.vue'
import ScheduleBar from './ScheduleBar.vue'
import OverlayHost from './OverlayHost.vue'
import PlanEntry from './PlanEntry.vue'
import { useOpenStep } from '../composables/useOpenSteps'
import { SERVER_UNAVAILABLE } from '../lib/open-steps'

const props = withDefaults(
  defineProps<{
    state: TranscriptState
    checklist?: PlanItem
    conversation?: string
    canStop?: boolean
    onStop?: (id: string) => Promise<boolean>
    onOpenRun?: OpenPanelRun
    canNavigate?: (itemId: string) => boolean
    showSchedule?: boolean
    /** `false` while the conversation's jobs have not been read: an empty list then is not zero. */
    read?: boolean
  }>(),
  { showSchedule: true, read: true },
)
const emit = defineEmits<{ navigate: [itemId: string] }>()
const openStep = useOpenStep()
const runs = computed(() => panelRuns(props.state, openStep))
/** While the server is away nothing here is known to run. */
const away = computed(() => openStep('') !== null)
/** No heading says "Running now" over rows that are all unknown or waiting for a person. */
const saysRunning = computed(
  () =>
    !away.value &&
    (runs.value.active.length === 0 || runs.value.active.some((row) => row.status === 'Running')),
)
const recent = computed(() => runs.value.past.find((row) => row.failed))
/** Everything the folded heading stands for: what runs now and what is coming up. */
const held = computed(
  () =>
    runs.value.active.length +
    (props.checklist ? 1 : 0) +
    (props.showSchedule ? runs.value.coming.length + props.state.schedule.dropped : 0),
)
/**
 * What the person last chose, kept on this computer: `'true'` is shut and `'false'` is open. Until
 * they choose, Jobs is open while it holds something and closed at zero. A choice holds while jobs
 * run and ends when Jobs holds nothing, whichever build saved it, and the card may not have been
 * there to see it end: it is also looked at when the card is drawn. Nothing is held until the
 * conversation's jobs have been read: a conversation still opening shows none, and that ends no
 * choice. It is then kept as `'auto'`,
 * which reads back as no choice. It is kept under its own key: what the earlier fold left under
 * `brobot2.cardRunningNowFolded` was never a choice made against this rule, so it counts for
 * nothing.
 */
type Fold = 'auto' | 'true' | 'false'
const fold = usePersistentChoice<Fold>(
  'brobot2.cardRunningNowChoice',
  'auto',
  (value): value is Fold => value === 'true' || value === 'false',
)
const shown = computed(() => (fold.value === 'auto' ? held.value > 0 : fold.value === 'false'))
watch(
  [held, () => props.read],
  ([now, read]) => {
    if (now === 0 && read) fold.value = 'auto'
  },
  { immediate: true },
)
/** An unfinished checklist whose turn is over stays listed, but not as running. */
const resting = computed(() => !!props.checklist && props.state.planId !== props.checklist.id)
const historyOpen = ref(false)
const unavailable = ref(false)
const asked = ref(new Set<string>())
watch(
  () => props.conversation,
  () => {
    historyOpen.value = false
    unavailable.value = false
    asked.value = new Set()
  },
)
watch(
  () => props.state.background.running.map((row) => row.id).join('\u0000'),
  () => {
    const live = new Set(props.state.background.running.map((row) => row.id))
    asked.value = new Set([...asked.value].filter((id) => live.has(id)))
  },
)
async function stop(id: string): Promise<void> {
  asked.value = new Set(asked.value).add(id)
  if (!(await props.onStop!(id))) {
    const next = new Set(asked.value)
    next.delete(id)
    asked.value = next
  }
}
async function open(run: Pick<PanelRun, 'target' | 'itemId'>): Promise<void> {
  historyOpen.value = false
  const conversation = props.conversation
  if (run.target && props.onOpenRun) {
    const opened = await props.onOpenRun(run.target)
    if (conversation !== props.conversation || opened) return
  }
  if (!props.onOpenRun && run.itemId) emit('navigate', run.itemId)
  else unavailable.value = true
}
</script>
<template>
  <CardSection
    class="running-now"
    icon="#i-bot"
    :count="held"
    :open="shown"
    data-cy="panel-agents"
    @toggle="fold = shown ? 'true' : 'false'"
  >
    <template #title><span data-cy="running-now-title">Jobs</span></template>
    <p v-if="!resting && saysRunning" class="subheading first">Running now</p>
    <CardSection
      v-if="checklist"
      class="checklist"
      icon="#i-check"
      fold="brobot2.cardChecklistFolded"
      data-cy="panel-todo"
    >
      <template #title
        >Checklist · {{ checklist.steps.filter((step) => step.status === 'done').length }} of
        {{ checklist.steps.length }}</template
      >
      <template #action>
        <button
          class="history"
          type="button"
          data-cy="checklist-open"
          :disabled="!onOpenRun && canNavigate?.(checklist.id) === false"
          @click="
            open({
              itemId: checklist.id,
              target: { kind: 'checklist', id: checklist.id, label: 'Checklist' },
            })
          "
        >
          Open
        </button>
      </template>
      <PlanEntry :item="checklist" embedded compact />
    </CardSection>
    <p v-if="resting && saysRunning && runs.active.length" class="subheading">Running now</p>
    <div data-cy="running-now-rows">
      <PanelRunRow
        v-for="run in runs.active"
        :key="run.key"
        :run="run"
        :conversation="conversation"
        :disabled="!onOpenRun && !!run.itemId && canNavigate?.(run.itemId) === false"
        :title="
          onOpenRun
            ? run.target?.kind === 'agent'
              ? 'Open transcript'
              : 'Open run'
            : 'Show this in the conversation'
        "
        :can-stop="canStop && !!onStop"
        :stopping="!!run.stopId && asked.has(run.stopId)"
        @open="void open(run)"
        @stop="void stop(run.stopId!)"
      />
      <CardEmpty
        v-if="!runs.active.length && !checklist"
        icon="#i-check"
        :says="away ? SERVER_UNAVAILABLE : 'Nothing running.'"
      />
    </div>
    <p v-if="state.background.dropped && !away" class="note">
      {{ droppedNote(state.background.dropped) }}
    </p>
    <template v-if="showSchedule && (runs.coming.length || state.schedule.dropped)">
      <p class="subheading">Coming up</p>
      <ScheduleBar :registry="state.schedule" embedded />
    </template>
    <template v-if="recent">
      <p class="subheading">Recently ended</p>
      <PanelRunRow :conversation="conversation" :run="recent" @open="void open(recent)" />
    </template>
    <div class="footer">
      <button class="history" type="button" data-cy="past-runs-open" @click="historyOpen = true">
        Past runs ({{ runs.past.length }}) →
      </button>
    </div>
  </CardSection>
  <OverlayHost v-if="historyOpen" label="Past runs" @close="historyOpen = false"
    ><PastRunsDialog
      :conversation="conversation"
      :runs="runs.past"
      @close="historyOpen = false"
      @open="void open($event)"
  /></OverlayHost>
  <OverlayHost v-if="unavailable" label="Run output" @close="unavailable = false"
    ><section class="missing">
      <p>Output not available</p>
      <button class="bb-button" type="button" @click="unavailable = false">Close</button>
    </section></OverlayHost
  >
</template>
<style scoped>
.running-now {
  margin: 0 var(--space-5) var(--space-5);
}
.checklist {
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}
.subheading {
  padding-top: var(--space-5);
  border-top: var(--border-width) solid var(--line);
  margin: var(--space-4) 0 0;
  color: var(--muted);
  font-size: var(--type-caption);
}
.subheading.first {
  padding-top: 0;
  border-top: 0;
  margin-top: 0;
}
.note {
  color: var(--muted);
  font-size: var(--type-caption);
}
.footer {
  padding-top: var(--space-5);
  border-top: var(--border-width) solid var(--line);
  display: flex;
  justify-content: flex-end;
}
.history {
  border: 0;
  background: none;
  color: var(--accent-text);
  padding: 0;
  font-size: var(--type-caption);
}
.missing {
  padding: var(--dialog-padding);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-lg);
  background: var(--panel);
  color: var(--text);
}
.missing p {
  margin-bottom: var(--space-5);
}
</style>
