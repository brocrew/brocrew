import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { BackgroundWorkEvent, RuntimeEvent } from '../../events'
import { BackgroundTasks } from '../background-tasks'
import { backgroundOutcome, MAX_BACKGROUND_WORK } from '../../background-work'
import { truncateToolSummary as truncate } from '../tool-summary'
import { isRecord, readField, readString } from '../../wire-values'

export function backgroundWorkEvents(
  message: Extract<SDKMessage, { type: 'system' }>,
  background: BackgroundTasks,
): RuntimeEvent[] {
  const subtype = message.subtype
  if (subtype === 'background_tasks_changed') {
    const raw = readField(message, 'tasks')
    if (!Array.isArray(raw)) return []
    const all = raw.filter(isRecord).map((task) => ({
      id: readString(task, 'task_id'),
      kind: readString(task, 'task_type'),
      description: truncate(readString(task, 'description')),
    }))
    const named = all.filter((task) => task.id !== '')
    const dropped = raw.length - Math.min(named.length, MAX_BACKGROUND_WORK)
    background.replace(named, dropped)
    return [levelEvent(background, subtype)]
  }
  const taskId = readString(message, 'task_id')
  if (!taskId) return []
  const toolUseId = readString(message, 'tool_use_id')
  if (toolUseId) background.bind(taskId, toolUseId)

  if (subtype === 'task_progress') {
    if (!background.has(taskId)) return []
    const run = background.progressFor(
      taskId,
      readString(message, 'summary') || readString(message, 'description'),
    )
    if (!run) return []
    const toolCallId = background.toolFor(taskId)
    return [
      {
        type: 'background_work',
        progress: { id: taskId, ...(toolCallId ? { toolCallId } : {}), run },
        source: subtype,
      },
    ]
  }

  if (subtype === 'task_started') {
    if (!background.has(taskId)) return []
    return [levelEvent(background, subtype)]
  }

  if (subtype === 'task_updated') {
    const patch = readField(message, 'patch')
    const status = readString(patch, 'status')
    const flag = isRecord(patch) ? patch['is_backgrounded'] : undefined
    const ended = background.update(taskId, {
      ...(status ? { status } : {}),
      ...(typeof flag === 'boolean' ? { isBackgrounded: flag } : {}),
    })
    if (!ended || !background.wasBackground(taskId)) return []
    return [endedEvent(message, taskId, status, background)]
  }

  if (subtype === 'task_notification') {
    const status = readString(message, 'status')
    if (!background.wasBackground(taskId)) return []
    background.finish(taskId)
    return [endedEvent(message, taskId, status, background)]
  }
  return []
}

/** The level: every task the provider says is running, and how many rows it said past the cap. */
function levelEvent(background: BackgroundTasks, source: string): RuntimeEvent {
  const dropped = background.dropped()
  return {
    type: 'background_work',
    running: background.snapshot(),
    ...(dropped > 0 ? { dropped } : {}),
    source,
  }
}

function endedEvent(
  message: Extract<SDKMessage, { type: 'system' }>,
  taskId: string,
  status: string,
  background: BackgroundTasks,
): RuntimeEvent {
  return {
    type: 'background_work',
    ended: endingOf(message, taskId, status, background),
    source: message.subtype,
  }
}

function endingOf(
  message: Extract<SDKMessage, { type: 'system' }>,
  taskId: string,
  status: string,
  background: BackgroundTasks,
): NonNullable<BackgroundWorkEvent['ended']> {
  const toolCallId = background.toolFor(taskId)
  const summary = truncate(readString(message, 'summary'))
  const outputFile = readString(message, 'output_file')
  const outcome = backgroundOutcome(status)
  const run = background.endingRun(taskId, summary, outcome)
  background.releaseTask(taskId)
  return {
    id: taskId,
    ...(run ? { run } : {}),
    ...(toolCallId ? { toolCallId } : {}),
    outcome,
    ...(summary ? { summary } : {}),
    ...(outputFile ? { outputFile } : {}),
  }
}
