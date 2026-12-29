<script setup lang="ts">
import type { PathsHere } from '../composables/useMessagePaths'
import { computed, ref, watch } from 'vue'
import { callWords } from '../lib/own-call'
import { didNotPlainlySucceed } from '../lib/tool-outcome'
import { runLine, type RunCall, type RunMember, type RunThought } from '../lib/tool-runs'
import ThinkingEntry from './ThinkingEntry.vue'
import ToolEntry from './ToolEntry.vue'

/**
 * Settled tool calls and finished thoughts as one line.
 * Calls with sub-agents, a workflow, a card or still running stay off this row (joinsARun).
 */
const props = withDefaults(
  defineProps<{
    paths?: PathsHere | null
    members: readonly RunMember[]
    canReadAnswer?: boolean
    canOpenDocument?: boolean
    /** Per call; when given, overrides canReadAnswer. */
    canReadAnswerFor?: (callId: string) => boolean
  }>(),
  { canReadAnswer: false, canOpenDocument: false },
)

const emit = defineEmits<{
  openAnswer: [callId: string, name: string]
  openDocument: [resourceId: string]
}>()

const open = ref(false)

const line = computed(() => runLine(props.members))
const calls = computed(() => props.members.filter((m): m is RunCall => m.kind === 'tool'))

/** A thought with no words gets no tab: its panel would be empty. */
const tabbed = computed(() =>
  props.members.filter((m) => m.kind === 'tool' || m.text.trim() !== ''),
)

/** The full line as the row's title, because `.detail` truncates with an ellipsis. */
const whole = computed(() =>
  [
    line.value.head,
    ...(line.value.memory ? ['this profile’s memory'] : []),
    line.value.detail,
    line.value.thoughts,
    ...line.value.undone,
    ...line.value.amiss,
  ]
    .filter(Boolean)
    .join(' · '),
)

/** `tabbed` can change while the run is open, so the index is clamped. */
const tab = ref(0)
watch(
  () => tabbed.value.length,
  (length) => {
    if (tab.value >= length) tab.value = Math.max(0, length - 1)
  },
)
const shown = computed(() => tabbed.value[Math.min(tab.value, tabbed.value.length - 1)])
const shownCall = computed(() => (shown.value?.kind === 'tool' ? shown.value : undefined))
const shownThought = computed<RunThought | undefined>(() =>
  shown.value?.kind === 'thinking' ? shown.value : undefined,
)

function moveTab(event: KeyboardEvent, index: number): void {
  const last = tabbed.value.length - 1
  const to =
    event.key === 'ArrowRight'
      ? Math.min(index + 1, last)
      : event.key === 'ArrowLeft'
        ? Math.max(index - 1, 0)
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? last
            : -1
  if (to < 0) return
  event.preventDefault()
  tab.value = to
  // Focus follows selection, so the focused tab is the one whose panel is shown.
  const strip = event.currentTarget as HTMLElement | null
  const next = strip?.parentElement?.children[to]
  if (next instanceof HTMLElement) next.focus()
}
</script>

<template>
  <div
    class="tool-run"
    data-cy="tool-run"
    :data-calls="calls.length"
    :data-thoughts="members.length - calls.length"
    :data-open="open"
  >
    <!-- ⛔ **The whole row when it is closed, and it is a `<button>` with an `aria-expanded`** —
         `ThinkingEntry`'s own disclosure to the attribute, because a person who has learned to read
         one of those has learned to read this. -->
    <component
      :is="tabbed.length > 0 ? 'button' : 'span'"
      class="head"
      :class="{ static: tabbed.length === 0 }"
      :type="tabbed.length > 0 ? 'button' : undefined"
      :aria-expanded="tabbed.length > 0 ? open : undefined"
      :title="whole"
      data-cy="tool-run-toggle"
      @click="tabbed.length > 0 && (open = !open)"
    >
      <!-- Thoughts with no words have nothing behind them, so a run of only those is not a disclosure. -->
      <svg v-if="tabbed.length > 0" class="icon bb-chevron" :class="{ open }" aria-hidden="true">
        <use href="#i-chevron" />
      </svg>
      <span class="label" data-cy="tool-run-head">{{ line.head }}</span>
      <!-- Keep the memory badge on the folded row, before `.detail`, so ellipsis truncates names rather than the activity label. -->
      <span v-if="line.memory" class="memory-mark" data-cy="tool-run-memory-mark"
        >this profile’s memory</span
      >
      <span v-if="line.detail" class="detail" data-cy="tool-run-detail">· {{ line.detail }}</span>
      <span v-if="line.thoughts" class="thoughts" data-cy="tool-run-thoughts"
        >· {{ line.thoughts }}</span
      >
      <span v-for="words in line.undone" :key="words" class="undone" data-cy="tool-run-undone"
        >· {{ words }}</span
      >
      <!-- 🔴 **The one loud thing on a quiet line** (587 §3). Settled and not plainly done, computed
           as the COMPLEMENT of the two success words rather than from a list of failures — see
           `runLine`. It takes `--waiting`, which is the colour the refusal notice beside it already
           uses, so two kinds of *this did not go the ordinary way* read as one grammar. -->
      <span v-for="word in line.amiss" :key="word" class="amiss" data-cy="tool-run-amiss"
        >· {{ word }}</span
      >
    </component>

    <div v-if="open && tabbed.length > 0" class="body">
      <!-- ⚑ **A tab per tool** (`EXT-013` §3.1's fourth row), and only when there is more than one:
           a strip of one tab is chrome around a thing that has no alternative. -->
      <div
        v-if="tabbed.length > 1"
        class="tabs"
        role="tablist"
        :aria-label="
          calls.length === tabbed.length
            ? 'The tool calls in this run'
            : 'The tool calls and thoughts in this run'
        "
      >
        <button
          v-for="(member, index) in tabbed"
          :id="`tool-run-tab-${member.id}`"
          :key="member.id"
          class="tab"
          :class="{
            on: index === tab,
            amiss:
              member.kind === 'tool' && member.undone === undefined && didNotPlainlySucceed(member),
          }"
          type="button"
          role="tab"
          :aria-selected="index === tab"
          :aria-controls="`tool-run-panel-${member.id}`"
          :tabindex="index === tab ? 0 : -1"
          :data-cy="`tool-run-tab-${member.id}`"
          @click="tab = index"
          @keydown="moveTab($event, index)"
        >
          {{ member.kind === 'tool' ? callWords(member) : 'thought' }}
        </button>
      </div>

      <!-- ⚠️ **A `tabpanel` with no `tablist` is an orphan**, and a run of one draws no strip — so
           the role and its label arrive together or not at all. -->
      <div
        v-if="shownCall"
        :id="`tool-run-panel-${shownCall.id}`"
        class="panel"
        :role="tabbed.length > 1 ? 'tabpanel' : undefined"
        :aria-labelledby="tabbed.length > 1 ? `tool-run-tab-${shownCall.id}` : undefined"
        :data-cy="`tool-run-panel-${shownCall.id}`"
      >
        <ToolEntry
          :key="shownCall.id"
          :item="shownCall"
          :paths="props.paths"
          :can-read-answer="props.canReadAnswerFor?.(shownCall.callId) ?? props.canReadAnswer"
          :can-open-document="props.canOpenDocument"
          opened
          @open-document="(resourceId) => emit('openDocument', resourceId)"
          @open-answer="(callId, name) => emit('openAnswer', callId, name)"
        />
      </div>

      <!-- A thought with words, drawn as it is on its own row and already open. -->
      <div
        v-else-if="shownThought"
        :id="`tool-run-panel-${shownThought.id}`"
        class="panel"
        :role="tabbed.length > 1 ? 'tabpanel' : undefined"
        :aria-labelledby="tabbed.length > 1 ? `tool-run-tab-${shownThought.id}` : undefined"
        :data-cy="`tool-run-panel-${shownThought.id}`"
      >
        <ThinkingEntry :key="shownThought.id" :item="shownThought" opened />
      </div>
    </div>
  </div>
</template>

<style scoped>
.tool-run {
  max-width: var(--measure-message);
  margin: 0 auto var(--space-6);
  padding-left: calc(var(--avatar-small) + var(--space-6));
}

.head {
  display: flex;
  max-width: 100%;
  align-items: center;
  padding: var(--space-6);
  border: var(--border-width) solid var(--line);
  background: var(--panel);
  /* The reasoning line's own ink, so the two quiet lines read as one kind of thing. */
  color: var(--faint);
  font-size: var(--type-caption);
  gap: var(--space-5);
  text-align: left;
  width: 100%;
  min-height: var(--control-h-touch);
  border-radius: var(--radius-card);
}

.head:not(.static):hover {
  color: var(--muted);
}

.detail,
.undone {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.thoughts {
  flex: 0 0 auto;
  white-space: nowrap;
}

/* The selected member's own row, inside the panel: no message-column indent of its own. */
.panel > .thinking,
.panel > .tool-entry {
  max-width: none;
  margin: 0;
  padding-left: 0;
}

.memory-mark {
  flex: 0 0 auto;
  padding: 0 var(--space-3);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-2xs);
  background: var(--wash-2);
  color: var(--text-soft);
  font-size: var(--type-caption);
}

.detail {
  flex-shrink: 100;
}

.amiss {
  color: var(--waiting);
  font-weight: var(--fw-semibold);
}

.body {
  margin-top: var(--space-3);
  padding: var(--space-6);
  border-left: var(--border-accent-width) solid var(--line-strong);
}

.tabs {
  display: flex;
  flex-wrap: wrap;
  margin-bottom: var(--space-4);
  gap: var(--space-3);
}

.tab {
  padding: var(--space-2) var(--space-4);
  border: var(--border-width) solid transparent;
  border-radius: var(--radius-2xs);
  background: transparent;
  color: var(--faint);
  font-size: var(--type-caption);
}

.tab:hover {
  color: var(--muted);
}

.tab.on {
  border-color: var(--line-strong);
  background: var(--wash-2);
  color: var(--text-soft);
}

.tab.amiss,
.tab.on.amiss {
  color: var(--waiting);
}
</style>
