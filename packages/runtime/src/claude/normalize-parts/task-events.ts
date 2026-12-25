import { nativeRun, agentInput, workflowInput, runLine } from '../../native-run'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { RuntimeEvent } from '../../events'
import { BackgroundTasks } from '../background-tasks'
import { backgroundOutcome } from '../../background-work'
import { truncateToolSummary as truncate } from '../tool-summary'
import { SubAgentTasks } from '../sub-agent-tasks'
import { WorkflowTasks } from '../workflow-tasks'
import {
  MAX_WORKFLOW_AGENTS,
  MAX_WORKFLOW_DESCRIPTION,
  workflowAgentState,
  type WorkflowAgent,
  type WorkflowPhase,
} from '../../workflow-run'
import { readField, readNumber, readString } from '../../wire-values'

// A prompt that is only Claude's notification block: the tag and its task id first, and nothing but
// whitespace after the first closing tag.
const NOTICE = /^<task-notification>\s*<task-id>[^<]*<\/task-id>/

const NOTICE_END = '</task-notification>'

/** Whether a prompt is only Claude's own notice that background work ended. */
export function isOnlyANotice(prompt: string): boolean {
  const end = prompt.indexOf(NOTICE_END)
  return NOTICE.test(prompt) && end > 0 && !prompt.slice(end + NOTICE_END.length).trim()
}

type TaskSubtype = 'task_started' | 'task_progress' | 'task_updated' | 'task_notification'
const isTaskSubtype = (subtype: string): subtype is TaskSubtype =>
  /^task_(started|progress|updated|notification)$/.test(subtype)

export function subAgentEvent(
  message: Extract<SDKMessage, { type: 'system' }>,
  tasks: SubAgentTasks,
  background: BackgroundTasks,
): RuntimeEvent | null {
  const subtype = message.subtype
  if (!isTaskSubtype(subtype)) return null
  const agentId = readString(message, 'task_id')
  if (!agentId) return null
  const parentToolCallId = readString(message, 'tool_use_id')
  const kind = readString(message, 'subagent_type')
  if (!admitsSubAgent(subtype, agentId, kind, message, tasks)) return null
  const usage = subAgentUsage(readField(message, 'usage'))
  const common = {
    agentId,
    idKind: 'task' as const,
    ...(parentToolCallId ? { parentToolCallId } : {}),
    ...(kind ? { kind } : {}),
    ...(usage ? { usage } : {}),
  }

  if (subtype === 'task_started') {
    const title = readString(message, 'description')
    const prompt = readString(message, 'prompt')
    // A background command's notification resumes an ended sub-agent as a repeat start whose prompt
    // is that notification. It is not what the sub-agent was asked, so the earlier input stays.
    const resumed = isOnlyANotice(prompt)
    return {
      type: 'sub_agent',
      phase: 'started',
      ...common,
      run:
        background.runFor(parentToolCallId) ??
        nativeRun('agent', {
          input: resumed
            ? undefined
            : agentInput(prompt || title, kind, readString(message, 'model')),
        }),
      ...(title ? { title } : {}),
    }
  }

  if (subtype === 'task_progress') {
    const lastTool = readString(message, 'last_tool_name')
    return {
      type: 'sub_agent',
      phase: 'progress',
      ...common,
      run: nativeRun('agent', {
        progress:
          runLine(readString(message, 'summary')) ??
          runLine(readString(message, 'description')) ??
          runLine(lastTool),
      }),
      ...(lastTool ? { lastTool } : {}),
    }
  }

  const terminal = taskOutcome(message)
  const outcome = terminal === 'stopped' ? 'interrupted' : terminal
  if (subtype === 'task_updated' && !outcome) return null
  const summary = readString(message, 'summary')
  background.releaseTask(agentId)
  return {
    type: 'sub_agent',
    phase: 'ended',
    ...common,
    run: nativeRun('agent', { result: runLine(summary) ?? outcome }),
    ...(outcome ? { outcome } : {}),
    ...(summary ? { summary } : {}),
  }
}

export function workflowRunEvent(
  message: Extract<SDKMessage, { type: 'system' }>,
  runs: WorkflowTasks,
  background: BackgroundTasks,
): RuntimeEvent | null {
  const subtype = message.subtype
  if (!isTaskSubtype(subtype)) return null
  const taskId = readString(message, 'task_id')
  if (!taskId) return null

  const roster = readField(message, 'workflow_progress')
  if (!admitsWorkflow(subtype, taskId, message, Array.isArray(roster), runs)) return null

  const toolUseId = runs.anchor(taskId, readString(message, 'tool_use_id'))
  const usage = subAgentUsage(readField(message, 'usage'))
  const parsed = Array.isArray(roster) ? readWorkflowProgress(roster) : null
  const description = truncate(
    subtype === 'task_progress'
      ? readString(message, 'summary')
      : readString(message, 'description') || readString(message, 'summary'),
    MAX_WORKFLOW_DESCRIPTION - 1,
  )
  const common = {
    type: 'workflow_run' as const,
    taskId,
    ...(toolUseId ? { toolUseId } : {}),
    ...(description ? { description } : {}),
    ...(parsed?.phases ? { phases: parsed.phases } : {}),
    ...(parsed?.agents ? { agents: parsed.agents } : {}),
    ...(parsed?.dropped ? { droppedAgents: parsed.dropped } : {}),
    ...(usage ? { usage } : {}),
    source: subtype,
  }

  if (subtype === 'task_started') {
    const name = truncate(readString(message, 'workflow_name'))
    return {
      ...common,
      run: nativeRun('workflow', {
        input: workflowInput(name, description, background.runFor(toolUseId)?.input),
      }),
      ...(name ? { name } : {}),
    }
  }

  if (subtype === 'task_progress')
    return {
      ...common,
      run: nativeRun('workflow', {
        progress:
          runLine(readString(message, 'summary')) ??
          runLine(
            parsed?.agents
              ?.filter((agent) => agent.state === 'running')
              .map((agent) =>
                [agent.label, agent.lastToolSummary ?? agent.lastTool].filter(Boolean).join(': '),
              )
              .join('; '),
          ),
      }),
    }

  const terminal = taskOutcome(message)
  const outcome = terminal === 'stopped' ? undefined : terminal
  if (subtype === 'task_updated' && !outcome) return null
  const outputFile = readString(message, 'output_file')
  background.releaseTask(taskId)
  return {
    ...common,
    outcome: outcome ?? 'unknown',
    run: nativeRun('workflow', { result: runLine(readString(message, 'summary')) ?? outcome }),
    ...(outputFile ? { outputFile } : {}),
  }
}

function admitsWorkflow(
  subtype: TaskSubtype,
  taskId: string,
  message: Extract<SDKMessage, { type: 'system' }>,
  carriesRoster: boolean,
  runs: WorkflowTasks,
): boolean {
  if (subtype === 'task_started') {
    return runs.start(
      taskId,
      readString(message, 'task_type'),
      readString(message, 'subagent_type'),
      readField(message, 'skip_transcript') === true,
    )
  }
  if (runs.knows(taskId)) return true
  return subtype === 'task_progress' && runs.join(taskId, carriesRoster)
}

function readWorkflowProgress(entries: readonly unknown[]): {
  phases?: WorkflowPhase[]
  agents?: WorkflowAgent[]
  dropped: number
} {
  const phases: WorkflowPhase[] = []
  const agents: WorkflowAgent[] = []
  let dropped = 0
  for (const entry of entries) {
    const kind = readString(entry, 'type')
    if (kind === 'workflow_phase') {
      const index = readNumber(entry, 'index')
      const title = readString(entry, 'title')
      if (index === undefined || !Number.isInteger(index) || index < 0) continue
      phases.push({ index, title: truncate(title) })
      continue
    }
    if (kind !== 'workflow_agent') continue
    const agentId = readString(entry, 'agentId')
    const phaseIndex = readNumber(entry, 'phaseIndex')
    if (!agentId || phaseIndex === undefined || !Number.isInteger(phaseIndex) || phaseIndex < 0)
      continue
    if (agents.length >= MAX_WORKFLOW_AGENTS) {
      dropped += 1
      continue
    }
    const model = truncate(readString(entry, 'model'))
    const lastTool = truncate(readString(entry, 'lastToolName'))
    const lastToolSummary = truncate(readString(entry, 'lastToolSummary'))
    const attempt = readNumber(entry, 'attempt')
    const queuedAt = readNumber(entry, 'queuedAt')
    const startedAt = readNumber(entry, 'startedAt')
    const tokens = readNumber(entry, 'tokens')
    const toolCalls = readNumber(entry, 'toolCalls')
    const durationMs = readNumber(entry, 'durationMs')
    agents.push({
      agentId,
      label: truncate(readString(entry, 'label') || agentId),
      phaseIndex,
      state: workflowAgentState(readString(entry, 'state')),
      ...(model ? { model } : {}),
      ...(queuedAt !== undefined ? { queuedAt } : {}),
      ...(startedAt !== undefined ? { startedAt } : {}),
      ...(attempt !== undefined && Number.isInteger(attempt) && attempt > 0 ? { attempt } : {}),
      ...(lastTool ? { lastTool } : {}),
      ...(lastToolSummary ? { lastToolSummary } : {}),
      ...(tokens !== undefined && tokens >= 0 ? { tokens } : {}),
      ...(toolCalls !== undefined && toolCalls >= 0 ? { toolCalls } : {}),
      ...(durationMs !== undefined && durationMs >= 0 ? { durationMs } : {}),
    })
  }
  return {
    ...(phases.length > 0 ? { phases } : {}),
    ...(agents.length > 0 ? { agents } : {}),
    dropped,
  }
}

function admitsSubAgent(
  subtype: TaskSubtype,
  agentId: string,
  kind: string,
  message: Extract<SDKMessage, { type: 'system' }>,
  tasks: SubAgentTasks,
): boolean {
  if (subtype === 'task_started') {
    const skipTranscript = readField(message, 'skip_transcript') === true
    return tasks.start(agentId, kind, readString(message, 'task_type'), skipTranscript)
  }
  if (tasks.knows(agentId)) return true
  return subtype === 'task_progress' && tasks.join(agentId, kind)
}

function taskOutcome(message: Extract<SDKMessage, { type: 'system' }>) {
  const status =
    message.subtype === 'task_updated'
      ? readString(readField(message, 'patch'), 'status')
      : readString(message, 'status')
  const outcome = backgroundOutcome(status === 'error' ? 'failed' : status)
  return outcome === 'unknown' ? undefined : outcome
}

function subAgentUsage(
  raw: unknown,
): { tokens?: number; toolCalls?: number; ms?: number } | undefined {
  const tokens = readNumber(raw, 'total_tokens')
  const toolCalls = readNumber(raw, 'tool_uses')
  const ms = readNumber(raw, 'duration_ms')
  if (tokens === undefined && toolCalls === undefined && ms === undefined) return undefined
  return {
    ...(tokens !== undefined ? { tokens } : {}),
    ...(toolCalls !== undefined ? { toolCalls } : {}),
    ...(ms !== undefined ? { ms } : {}),
  }
}
