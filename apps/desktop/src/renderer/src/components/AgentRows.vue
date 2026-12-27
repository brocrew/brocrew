<script setup lang="ts">
import { computed } from 'vue'
import { useWhoCalledWhom, type RunningConversation } from '../composables/useWhoCalledWhom'
import { agentStateWords } from '../../../shared/agent-state'
import { byConversation } from '../../../shared/what-is-being-done'
import { formatTokens } from '../lib/context-meter'

/**
 * A connection's conversations keep their state word unless plainly active. A turn that needs
 * a person keeps its attention word even while it runs.
 */
const props = defineProps<{
  agents: readonly RunningConversation[]
  heading: string
  /** What the line says when there is none. */
  none: string
  /** Those kept on the account their login had before. */
  onThePreviousAccount?: ReadonlySet<string> | undefined
}>()
const emit = defineEmits<{ open: [conversation: string] }>()

const cast = useWhoCalledWhom()
const listed = computed(
  () => new Map((cast.listedConversations.value ?? []).map((row) => [row.sessionId, row])),
)
const atWork = computed(() =>
  cast.atWork.value === null ? null : byConversation(cast.atWork.value),
)

/** The tokens a conversation holds, or null where none has been reported. */
function contextOf(conversation: string): number | null {
  const reading = atWork.value?.get(conversation)?.context
  return reading === null || reading === undefined || reading.kind === 'unknown'
    ? null
    : reading.used
}

const rows = computed(() =>
  props.agents
    .map((row) => ({
      ...row,
      standing: row.state.is === 'active' ? null : agentStateWords(row.state),
      who: listed.value.get(row.sessionId)?.label ?? 'Conversation',
      label: listed.value.get(row.sessionId)?.named?.label ?? null,
      context: contextOf(row.sessionId),
    }))
    .sort(
      (a, b) =>
        Number(a.standing !== null) - Number(b.standing !== null) ||
        (b.context ?? -1) - (a.context ?? -1),
    ),
)
</script>

<template>
  <p v-if="rows.length === 0" class="none">{{ props.none }}</p>
  <div v-else class="working">
    <div class="row labels" aria-hidden="true">
      <span>{{ props.heading }}</span
      ><span>Model</span><span>Effort</span><span>Context</span>
    </div>
    <button
      v-for="row in rows"
      :key="row.sessionId"
      type="button"
      class="row"
      title="Open the conversation"
      :disabled="cast.goTo.value === null"
      :data-cy="`usage-row-${row.sessionId}`"
      @click="emit('open', row.sessionId)"
    >
      <span class="who">
        <strong>{{ row.who }}</strong> <code v-if="row.label">{{ row.label }}</code>
        <span v-if="props.onThePreviousAccount?.has(row.sessionId)" class="previous-account">
          previous account
        </span>
        <span v-if="row.standing" class="standing">{{ ` ${row.standing}` }}</span>
      </span>
      <code>{{ row.model ?? '—' }}</code>
      <span>{{ row.reasoningEffort ?? '—' }}</span>
      <span>{{ row.context === null ? '—' : formatTokens(row.context) }}</span>
    </button>
  </div>
</template>

<style scoped>
.none {
  color: var(--muted);
  font-size: var(--type-caption);
}

.working {
  display: grid;
  grid-template-columns:
    minmax(0, 2fr) minmax(0, 2fr) minmax(max-content, 1fr)
    minmax(max-content, 1fr);
  column-gap: var(--space-4);
  margin-top: var(--space-5);
  font-size: var(--type-caption);
}

.row {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
  padding: var(--space-2) var(--space-3);
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  overflow-wrap: anywhere;
}

button.row:hover:enabled {
  background: var(--wash-4);
}

.previous-account {
  color: var(--waiting);
}

.standing {
  color: var(--muted);
}

.labels {
  color: var(--muted);
}
</style>
