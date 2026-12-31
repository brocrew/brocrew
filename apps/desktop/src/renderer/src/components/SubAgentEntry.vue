<script setup lang="ts">
import MarkdownWords from './MarkdownWords.vue'
import type { PathsHere } from '../composables/useMessagePaths'
import { computed } from 'vue'
import { useOpenStep } from '../composables/useOpenSteps'
import { facetsOfState, subAgentFacets, type AgentFacets } from '../lib/agent-state'
import type { SubAgentCard } from '../lib/transcript'
import type { ChildWorkInput } from '../../../shared/runtime-ipc'
import AgentState from './AgentState.vue'
import { pathTail } from '../../../shared/path-tail'
import { plainChatPreview, renderChatMarkdownAsWritten } from '../lib/markdown'
import { pathsNamedIn } from '../lib/the-paths-a-message-names'

const props = withDefaults(
  defineProps<{
    card: SubAgentCard
    paths?: PathsHere | null
    placement?: 'transcript' | 'nested'
    layout?: 'row' | 'details'
    model?: string
    canOpenTranscript?: boolean
    suppliedFacets?: AgentFacets
    suppliedStatus?: string
  }>(),
  { placement: 'transcript', layout: 'row', canOpenTranscript: true },
)
const emit = defineEmits<{
  openChild: [what: ChildWorkInput, label: string]
}>()
const anonymous = computed(() => (props.card.origin === 'observed' ? 'nested agent' : 'agent'))
const openLabel = computed(() => props.card.title || props.card.kind || anonymous.value)
const openStep = useOpenStep()
/** Said of an agent last reported running, while its server is away. */
const away = computed(() => (props.card.running ? openStep(props.card.agentId) : null))
const status = computed(() => {
  if (away.value !== null) return 'away'
  return props.card.running ? 'running' : (props.card.outcome ?? 'unreported')
})
const statusLabel = computed(
  () =>
    away.value ?? props.suppliedStatus ?? (status.value === 'unreported' ? 'ended' : status.value),
)
const facets = computed(() =>
  away.value === null
    ? (props.suppliedFacets ?? subAgentFacets(props.card))
    : facetsOfState({ is: 'disconnected' }),
)
const detail = computed(() => {
  const text = props.card.title
  if (!text || props.layout === 'row') return text
  const [path] = pathsNamedIn(renderChatMarkdownAsWritten(text))
  return path ? pathTail(path) : plainChatPreview(text)
})

function openTranscript(): void {
  emit('openChild', { part: 'transcript', agentId: props.card.agentId }, openLabel.value)
}
</script>

<template>
  <div
    class="subagent"
    data-cy="subagent-entry"
    :data-status="status"
    :data-placement="placement"
    :data-layout="layout"
    :data-agent-id="card.agentId"
    :title="card.agentId"
  >
    <div class="head" data-cy="subagent-head">
      <AgentState size="compact" v-bind="facets" :label="card.kind || anonymous" name-beside />
      <div class="who">
        <strong data-cy="subagent-kind">{{ card.kind || anonymous }}</strong>
        <span v-if="model" class="model" data-cy="subagent-model">{{ model }}</span>
        <MarkdownWords
          v-if="card.title && layout === 'row'"
          class="title"
          data-cy="subagent-title"
          :text="card.title"
          :paths="props.paths"
        />
      </div>
      <div
        v-if="(card.running && card.lastTool) || (layout === 'details' && detail)"
        class="activity"
        :title="card.title"
      >
        <span v-if="card.running && card.lastTool" class="doing" data-cy="subagent-last-tool">
          {{ card.lastTool }}
        </span>
        <template v-if="layout === 'details' && detail">
          <span v-if="card.running && card.lastTool" aria-hidden="true"> · </span>
          <span class="detail" dir="auto" data-cy="subagent-title">{{ detail }}</span>
        </template>
      </div>
      <div v-if="$slots.metadata" class="metadata"><slot name="metadata" /></div>
      <span class="status" data-cy="subagent-status">{{ statusLabel }}</span>
      <button
        v-if="canOpenTranscript"
        class="open-transcript"
        type="button"
        aria-label="Open transcript"
        data-cy="subagent-open-transcript"
        @click="openTranscript"
      >
        <span class="action-label">Open transcript</span> <span aria-hidden="true">→</span>
      </button>
    </div>
    <slot />
  </div>
</template>

<style scoped>
.subagent {
  min-width: 0;
  margin: var(--space-3) 0 0;
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-md);
  background: var(--panel);
  container-type: inline-size;
}

[data-placement='transcript'] {
  width: 100%;
  max-width: var(--measure-message);
  margin: var(--space-3) auto var(--space-6);
}

.head {
  display: flex;
  height: 43px;
  min-width: 0;
  align-items: center;
  padding: 0 var(--space-6);
  gap: var(--space-4);
  font-size: var(--type-caption);
}

.who {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: baseline;
  gap: var(--space-3);
}

.who strong,
.title,
.doing {
  overflow: hidden;
  min-width: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.who strong {
  flex-shrink: 0;
  max-width: 40%;
  color: var(--text-soft);
  font-weight: var(--fw-semibold);
}

.title,
.doing,
.model {
  color: var(--muted);
}

.activity,
.metadata {
  display: contents;
}

.doing {
  max-width: 15%;
  font-family: var(--font-mono);
}

.status,
.open-transcript {
  flex: none;
  white-space: nowrap;
}

.status {
  color: var(--muted);
}

.subagent[data-status='running'] > .head > .status {
  color: var(--accent-text);
}

.subagent[data-status='completed'] > .head > .status {
  color: var(--success);
}

.subagent[data-status='failed'] > .head > .status {
  color: var(--danger);
}

.open-transcript {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--accent-text);
  font: inherit;
}

.open-transcript:hover {
  text-decoration: underline;
}

@container (max-width: 500px) {
  .action-label {
    display: none;
  }
}

[data-layout='details'] > .head {
  display: grid;
  height: auto;
  min-width: 0;
  padding: var(--space-4) var(--space-5);
  gap: var(--space-2) var(--space-4);
  grid-template-columns: 26px minmax(0, 1fr) auto;
}

[data-layout='details'] .head > :first-child {
  grid-column: 1;
  grid-row: 1 / span 3;
  align-self: start;
}

[data-layout='details'] .who {
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  grid-column: 2;
  grid-row: 1;
}

[data-layout='details'] .who strong {
  max-width: 100%;
  font-size: var(--type-small);
  white-space: normal;
  overflow-wrap: anywhere;
}

[data-layout='details'] .model {
  min-width: 0;
  overflow-wrap: anywhere;
}

[data-layout='details'] .activity {
  display: block;
  overflow: hidden;
  grid-column: 2;
  grid-row: 2;
  color: var(--muted);
  font-family: var(--font-mono);
  text-overflow: ellipsis;
  white-space: nowrap;
}

[data-layout='details'] .doing {
  max-width: none;
}

[data-layout='details'] .metadata {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  grid-column: 2;
  grid-row: 3;
}

[data-layout='details'] .status {
  grid-column: 3;
  grid-row: 1;
  white-space: normal;
}

[data-layout='details'] .open-transcript {
  grid-column: 3;
  grid-row: 3;
  align-self: end;
}

@container (max-width: 500px) {
  [data-layout='details'] .head {
    grid-template-columns: 24px minmax(0, 1fr);
  }

  [data-layout='details'] .status {
    grid-column: 2;
    grid-row: 4;
  }

  [data-layout='details'] .open-transcript {
    grid-column: 2;
    grid-row: 4;
    justify-self: end;
  }

  [data-layout='details'] .action-label {
    display: inline;
  }
}
</style>
