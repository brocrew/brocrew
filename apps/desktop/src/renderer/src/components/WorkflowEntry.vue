<script setup lang="ts">
import type { PathsHere } from '../composables/useMessagePaths'
import { vButtonKeys } from '../lib/button-keys'
import { computed, ref } from 'vue'
import { pathTail } from '../../../shared/path-tail'
import { workflowAgentFacets, workflowAgentStopped } from '../lib/agent-state'
import type { ChildWorkInput } from '../../../shared/runtime-ipc'
import type { WorkflowRunCard } from '../lib/transcript'
import { workflowPhaseState } from '../lib/workflow'
import MarkdownWords from './MarkdownWords.vue'
import { counted } from '../../../shared/count-words'
import SubAgentEntry from './SubAgentEntry.vue'
import RunInput from './RunInput.vue'
import { useOpenStep } from '../composables/useOpenSteps'

const props = withDefaults(
  defineProps<{
    paths?: PathsHere | null
    run: WorkflowRunCard
    opened?: boolean
    embedded?: boolean
    canOpenChild?: boolean
    canOpenOutput?: boolean
  }>(),
  { canOpenChild: true, canOpenOutput: true, embedded: false },
)

const emit = defineEmits<{
  openOutput: [taskId: string, workflow: string]
  openChild: [what: ChildWorkInput, label: string]
}>()

const open = ref(props.embedded || (props.opened ?? false))

const progress = computed(() => {
  const words = props.run.run?.progress
  return words === props.run.description ? undefined : words
})

const asked = ref(new Map<number, boolean>())

function togglePhase(phase: { index: number; state: string; agents: unknown[] }): void {
  const next = new Map(asked.value)
  next.set(phase.index, !listsRows(phase))
  asked.value = next
}

function listsByDefault(state: string): boolean {
  return state === 'running' || state === 'failed'
}

function listsRows(phase: { index: number; state: string; agents: unknown[] }): boolean {
  if (phase.agents.length === 0) return false
  return asked.value.get(phase.index) ?? listsByDefault(phase.state)
}

function phaseControl(phase: { agents: unknown[] }): boolean {
  return phase.agents.length > 0
}

const bodyId = computed(() => `workflow-body-${props.run.taskId}`)

const status = computed(() => {
  if (props.run.running) return 'running'
  if (props.run.unfinished === true) return 'unfinished'
  return props.run.outcome ?? 'unknown'
})

const STATUS_WORD: Record<string, string> = {
  running: 'running',
  completed: 'completed',
  failed: 'failed',
  // An ending we saw and could not read. Not rounded to `completed`, which would put a green word
  // under a run nobody said succeeded.
  unknown: 'ended, outcome not reported',
  unfinished: 'did not finish',
}

const openStep = useOpenStep()
/** The server's absence, where a run or one of its agents was last reported running. */
const away = computed(() => (props.run.running ? openStep(props.run.taskId) : null))
const statusWord = computed(() => away.value ?? STATUS_WORD[status.value] ?? status.value)

const phases = computed(() =>
  props.run.phases.map((phase) => {
    const agents = props.run.agents.filter((agent) => agent.phaseIndex === phase.index)
    return {
      ...phase,
      state: workflowPhaseState(props.run.agents, phase.index),
      agents,
      done: agents.filter((agent) => agent.state === 'done').length,
      failed: agents.filter((agent) => agent.state === 'failed').length,
    }
  }),
)

const phaseOf = computed(() => {
  const started = phases.value.filter((phase) => phase.state !== 'empty')
  if (started.length === 0 || phases.value.length === 0) return ''
  return `phase ${started[started.length - 1]!.index} of ${phases.value.length}`
})

const tally = computed(() => {
  const agents = props.run.agents
  if (agents.length === 0) return ''
  const stopped = agents.filter((agent) => workflowAgentStopped(agent, props.run)).length
  const running = agents.filter((agent) => agent.state === 'running').length - stopped
  const queued = agents.filter((agent) => agent.state === 'queued').length
  const done = agents.filter((agent) => agent.state === 'done').length
  const failed = agents.filter((agent) => agent.state === 'failed').length
  return [
    running > 0 && away.value === null ? `${running} running` : '',
    stopped > 0 ? `${stopped} not reported` : '',
    queued > 0 ? `${queued} queued` : '',
    done > 0 ? `${done} done` : '',
    failed > 0 ? `${failed} failed` : '',
  ]
    .filter(Boolean)
    .join(' · ')
})

function usageLine(u: { tokens?: number; toolCalls?: number; ms?: number } | undefined): string {
  if (!u) return ''
  const parts = [
    u.tokens !== undefined ? `${Math.round(u.tokens / 100) / 10}k tokens` : '',
    u.toolCalls !== undefined ? counted(u.toolCalls, 'tool') : '',
    u.ms !== undefined
      ? u.ms < 1000
        ? `${Math.round(u.ms)} ms`
        : `${(u.ms / 1000).toFixed(1)} s`
      : '',
  ].filter(Boolean)
  return parts.join(' · ')
}

const runUsage = computed(() => usageLine(props.run.usage))

function agentUsage(agent: { tokens?: number; toolCalls?: number; durationMs?: number }): string {
  return usageLine({
    ...(agent.tokens !== undefined ? { tokens: agent.tokens } : {}),
    ...(agent.toolCalls !== undefined ? { toolCalls: agent.toolCalls } : {}),
    ...(agent.durationMs !== undefined ? { ms: agent.durationMs } : {}),
  })
}

const AGENT_WORD: Record<string, string> = {
  queued: 'awaiting a slot',
  running: 'running',
  done: 'completed',
  failed: 'failed',
  unknown: 'state not reported',
}

function failureNote(agent: { lastTool?: string; lastToolSummary?: string }): string {
  if (agent.lastToolSummary) return `last: ${agent.lastTool ?? 'a tool'} — ${agent.lastToolSummary}`
  if (agent.lastTool) return `last: ${agent.lastTool}`
  return 'no reason was reported'
}

const hasAgents = computed(() => props.run.agents.length > 0)

const outputName = computed(() => {
  const path = props.run.outputFile
  if (path === undefined) return ''
  return pathTail(path) || path
})
</script>

<template>
  <div
    class="workflow"
    :class="{ embedded }"
    data-cy="workflow-entry"
    :data-status="status"
    :data-task-id="run.taskId"
  >
    <div
      class="wf-head"
      :role="embedded ? undefined : 'button'"
      :tabindex="embedded ? undefined : 0"
      :aria-expanded="embedded ? undefined : open"
      :aria-controls="!embedded && open ? bodyId : undefined"
      data-cy="workflow-head"
      @click="!embedded && (open = !open)"
      v-button-keys
    >
      <span class="wf-dot" :class="away === null ? status : undefined"></span>
      <div class="wf-who">
        <strong data-cy="workflow-name">{{ run.name || 'workflow' }}</strong>
        <MarkdownWords
          v-if="run.description"
          class="wf-desc"
          data-cy="workflow-description"
          :text="run.description"
          :paths="props.paths"
        />
      </div>
      <span class="wf-meta">
        <span v-if="phaseOf" class="wf-phase-of" data-cy="workflow-phase-of">{{ phaseOf }}</span>
        <span v-if="tally && !embedded" class="wf-tally" data-cy="workflow-tally">{{ tally }}</span>
        <span class="wf-status" data-cy="workflow-status">{{ statusWord }}</span>
        <span v-if="runUsage" class="wf-usage" data-cy="workflow-usage">{{ runUsage }}</span>
        <svg v-if="!embedded" class="icon bb-chevron" :class="{ open }">
          <use href="#i-chevron" />
        </svg>
      </span>
    </div>

    <RunInput
      v-if="open"
      :text="run.run?.input"
      :progress="progress"
      :result="run.run?.result"
      folded
    />
    <div v-if="open" :id="bodyId" class="wf-tree" data-cy="workflow-tree">
      <section
        v-for="phase in phases"
        :key="phase.index"
        class="wf-phase"
        :data-state="phase.state"
        :data-cy="`workflow-phase-${phase.index}`"
      >
        <component
          :is="phaseControl(phase) ? 'button' : 'div'"
          class="wf-phase-head"
          :class="{ control: phaseControl(phase) }"
          :type="phaseControl(phase) ? 'button' : undefined"
          :aria-expanded="phaseControl(phase) ? String(listsRows(phase)) : undefined"
          :aria-controls="listsRows(phase) ? `${bodyId}-p${phase.index}` : undefined"
          :data-cy="`workflow-phase-head-${phase.index}`"
          @click="phaseControl(phase) && togglePhase(phase)"
        >
          <span
            class="wf-chip"
            :class="away === null || phase.state !== 'running' ? phase.state : undefined"
            data-cy="workflow-phase-chip"
          >
            <template v-if="phase.state === 'done'">✓</template>
            <template v-else-if="phase.state === 'failed'">!</template>
            <template v-else>{{ phase.index }}</template>
          </span>
          <strong class="wf-phase-title">{{ phase.title }}</strong>
          <span class="wf-phase-tally" data-cy="workflow-phase-tally">
            {{ phase.agents.length }}
            {{ phase.agents.length === 1 ? 'agent' : 'agents' }}
            <template v-if="phase.state === 'done'"> · done</template>
            <template v-else-if="phase.state === 'failed'"> · {{ phase.failed }} failed</template>
            <template v-else-if="phase.state === 'empty'"> · not started</template>
            <template v-else> · {{ phase.done }} of {{ phase.agents.length }} done</template>
          </span>
          <svg
            v-if="phaseControl(phase)"
            class="icon bb-chevron"
            :class="{ open: listsRows(phase) }"
            data-cy="workflow-phase-chevron"
          >
            <use href="#i-chevron" />
          </svg>
        </component>

        <ol
          v-if="listsRows(phase)"
          :id="`${bodyId}-p${phase.index}`"
          class="wf-agents"
          :data-cy="`workflow-agents-${phase.index}`"
        >
          <li
            v-for="agent in phase.agents"
            :key="agent.agentId"
            class="wf-agent"
            :data-state="workflowAgentStopped(agent, props.run) ? 'unknown' : agent.state"
            data-cy="workflow-agent"
          >
            <SubAgentEntry
              placement="nested"
              layout="details"
              :model="agent.model"
              :card="{
                agentId: agent.agentId,
                kind: agent.label,
                title: agent.state === 'failed' ? undefined : agent.lastToolSummary,
                running: agent.state === 'running' && !workflowAgentStopped(agent, run),
                lastTool: workflowAgentStopped(agent, run) ? undefined : agent.lastTool,
                outcome:
                  agent.state === 'done'
                    ? 'completed'
                    : agent.state === 'failed'
                      ? 'failed'
                      : undefined,
                body: [],
              }"
              :supplied-facets="workflowAgentFacets(agent, run)"
              :supplied-status="
                workflowAgentStopped(agent, run)
                  ? AGENT_WORD.unknown
                  : (AGENT_WORD[agent.state] ?? agent.state)
              "
              :can-open-transcript="agent.state !== 'queued' && canOpenChild"
              @open-child="(what) => emit('openChild', what, agent.label)"
            >
              <template #metadata>
                <span v-if="(agent.attempt ?? 1) > 1" class="wf-attempt" data-cy="workflow-attempt"
                  >attempt {{ agent.attempt }}</span
                >
                <span
                  v-if="agentUsage(agent)"
                  class="wf-agent-usage"
                  data-cy="workflow-agent-usage"
                  >{{ agentUsage(agent) }}</span
                >
              </template>
              <p v-if="agent.state === 'failed'" class="wf-reason" data-cy="workflow-agent-reason">
                {{ failureNote(agent) }}
              </p>
            </SubAgentEntry>
          </li>
        </ol>
      </section>

      <p v-if="run.droppedAgents" class="wf-dropped" data-cy="workflow-dropped">
        {{ run.droppedAgents }} more agents were reported than this view holds.
      </p>

      <footer v-if="!run.running" class="wf-foot" data-cy="workflow-foot">
        <span class="wf-foot-status" :class="status">{{ statusWord }}</span>
        <span v-if="runUsage" class="wf-foot-usage">{{ runUsage }}</span>

        <button
          v-if="hasAgents && props.canOpenChild"
          class="wf-open"
          type="button"
          data-cy="workflow-open-journal"
          title="Each agent's actual return value"
          @click="
            emit('openChild', { part: 'journal', taskId: run.taskId }, run.name || 'workflow')
          "
        >
          Journal →
        </button>
        <button
          v-if="hasAgents && props.canOpenChild"
          class="wf-open"
          type="button"
          data-cy="workflow-open-script"
          title="The script that fanned these agents out"
          @click="emit('openChild', { part: 'script', taskId: run.taskId }, run.name || 'workflow')"
        >
          Script →
        </button>
        <button
          v-if="run.outputFile && props.canOpenOutput"
          class="wf-open"
          type="button"
          data-cy="workflow-open-output"
          @click="emit('openOutput', run.taskId, run.name || 'workflow')"
        >
          Open output →
          <span class="wf-file">{{ outputName }}</span>
        </button>
        <span v-else-if="run.outputFile" class="wf-output-name" data-cy="workflow-output-name">
          output <span class="wf-file">{{ outputName }}</span>
        </span>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.workflow {
  --wf-tree-max: 340px;

  margin: var(--space-3) 0 0;
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--wash-2);
}

.wf-head {
  display: flex;
  width: 100%;
  min-height: 28px;
  align-items: center;
  padding: var(--space-3) var(--space-6);
  border: 0;
  background: transparent;
  color: var(--muted);
  font-size: var(--type-caption);
  gap: var(--space-4);
  flex-wrap: wrap;
  text-align: left;
}

.wf-head:hover {
  background: var(--wash-3);
}

.wf-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--faint);
}

.wf-dot.running {
  background: var(--accent);
  box-shadow: var(--accent-glow-weak);
}

.wf-dot.completed {
  background: var(--success);
}

.wf-dot.failed {
  background: var(--danger);
}

.wf-who {
  min-width: 0;
  flex: 1;
  flex-basis: 220px;
}

.wf-who strong {
  display: block;
  color: var(--text-soft);
  font-weight: var(--fw-bold);
  overflow-wrap: anywhere;
}

.wf-desc {
  display: block;
  color: var(--muted);
  font-size: var(--type-caption);
  overflow-wrap: anywhere;
}

.wf-meta {
  display: inline-flex;
  min-width: 0;
  flex-wrap: wrap;
  align-items: center;
  color: var(--faint);
  font-size: var(--type-caption);
  gap: var(--space-4);
}

.wf-phase-of {
  color: var(--accent-2-text);
}

.wf-usage,
.wf-agent-usage,
.wf-foot-usage {
  font-family: var(--font-mono);
}

.wf-tree {
  max-height: var(--wf-tree-max);
  padding: 0 var(--space-6) var(--space-4);
  border-top: var(--border-width) solid var(--line);
  overflow-y: auto;
}

.wf-phase {
  padding: var(--space-4) 0 0;
}

.wf-phase-head {
  display: flex;
  width: 100%;
  align-items: center;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--muted);
  font-size: var(--type-caption);
  gap: var(--space-4);
  text-align: left;
}

.wf-phase-head.control:hover .wf-phase-tally {
  color: var(--muted);
}

.wf-phase-head .bb-chevron {
  margin-left: auto;
  color: var(--faint);
}

.wf-chip {
  display: inline-flex;
  width: 16px;
  height: 16px;
  align-items: center;
  justify-content: center;
  border: var(--border-width) dashed var(--faint);
  border-radius: var(--radius-pill);
  color: var(--faint);
  font-size: var(--type-caption);
}

.wf-chip.running {
  border-style: solid;
  border-color: var(--accent);
  background: var(--accent-solid-bg);
  color: var(--accent-ink);
}

.wf-chip.done {
  border-style: solid;
  border-color: var(--success);
  color: var(--success);
}

.wf-chip.failed {
  border-style: solid;
  border-color: var(--danger);
  color: var(--danger);
}

.wf-phase-title {
  color: var(--text-soft);
}

.wf-phase-tally {
  color: var(--faint);
  font-size: var(--type-caption);
}

.wf-agents {
  margin: var(--space-3) 0 0;
  padding: 0;
  list-style: none;
}

.wf-agent {
  padding: var(--space-2) 0;
}

.wf-attempt {
  margin-left: var(--space-3);
  color: var(--accent-2-text);
  font-size: var(--type-caption);
}

.wf-reason {
  margin: var(--space-2) 0 0 var(--space-7);
  color: var(--danger);
  font-size: var(--type-caption);
  overflow-wrap: anywhere;
}

.wf-dropped {
  margin: var(--space-4) 0 0;
  color: var(--muted);
  font-size: var(--type-caption);
}

.wf-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  margin-top: var(--space-4);
  padding-top: var(--space-4);
  border-top: var(--border-width) solid var(--line);
  color: var(--faint);
  font-size: var(--type-caption);
  gap: var(--space-4);
}

.wf-foot-status.completed {
  color: var(--success);
}

.wf-foot-status.failed {
  color: var(--danger);
}

.wf-open {
  margin-left: auto;
  padding: var(--space-2) var(--space-4);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--accent-text);
  font-size: var(--type-caption);
}

.wf-open:hover {
  background: var(--wash-3);
}

.wf-output-name {
  margin-left: auto;
  color: var(--muted);
  font-size: var(--type-caption);
  user-select: text;
}

.wf-file {
  margin-left: var(--space-3);
  color: var(--faint);
  font-family: var(--font-mono);
  overflow-wrap: anywhere;
}

.embedded {
  margin: 0;
  border: 0;
  background: transparent;
}

.embedded .wf-head {
  padding: 0 0 var(--space-5);
  cursor: default;
}

.embedded .wf-head:hover {
  background: transparent;
}

.embedded .wf-who strong {
  font-size: var(--type-body);
}

.embedded .wf-desc {
  margin-top: var(--space-2);
}

.embedded .wf-meta {
  width: 100%;
  margin-left: calc(6px + var(--space-4));
}

.embedded[data-status='running'] .wf-status {
  color: var(--accent-text);
}

.workflow[data-status='completed'] .wf-status {
  color: var(--success);
}

.workflow[data-status='failed'] .wf-status {
  color: var(--danger);
}

.embedded :deep(.run-input) {
  padding: var(--space-4) 0;
  border-top: var(--border-width) solid var(--line);
  border-bottom: 0;
  color: var(--muted);
}

.embedded .wf-tree {
  max-height: none;
  padding: 0;
  overflow: visible;
}

.embedded .wf-phase {
  padding-top: var(--space-5);
}

.embedded .wf-phase-head {
  min-height: 24px;
}

.embedded .wf-agent-usage {
  color: var(--faint);
  font-family: var(--font-sans);
}
</style>
