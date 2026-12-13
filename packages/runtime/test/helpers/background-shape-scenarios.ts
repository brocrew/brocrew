import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { normalizeMessage } from '../../src/claude/normalize'
import { BackgroundTasks } from '../../src/claude/background-tasks'
import { MAX_BACKGROUND_WORK } from '../../src/background-work'
import type { RuntimeEvent } from '../../src/index'

/**
 * Frames in, the background events out, for each way a Claude background task can reach the
 * runtime: the level (the whole set the provider says is running), its binding to a tool call, its
 * progress and its two endings. Each scenario feeds a fresh set of tasks the frames in order and
 * returns what every frame gave, so the shapes can be compared whole.
 */

const sdk = (message: Record<string, unknown>): SDKMessage => message as unknown as SDKMessage

const level = (tasks: unknown): SDKMessage =>
  sdk({ type: 'system', subtype: 'background_tasks_changed', tasks, session_id: 's' })
const started = (taskId: string, toolUseId: string, type = 'local_bash'): SDKMessage =>
  sdk({
    type: 'system',
    subtype: 'task_started',
    task_id: taskId,
    tool_use_id: toolUseId,
    task_type: type,
    description: `run ${taskId}`,
    session_id: 's',
  })
const progress = (taskId: string, text: string): SDKMessage =>
  sdk({ type: 'system', subtype: 'task_progress', task_id: taskId, summary: text, session_id: 's' })
const notification = (taskId: string, status: string, extra: Record<string, unknown> = {}) =>
  sdk({
    type: 'system',
    subtype: 'task_notification',
    task_id: taskId,
    status,
    session_id: 's',
    ...extra,
  })
const updated = (taskId: string, patch: Record<string, unknown>): SDKMessage =>
  sdk({ type: 'system', subtype: 'task_updated', task_id: taskId, patch, session_id: 's' })
const call = (id: string, name: string, input: Record<string, unknown>): SDKMessage =>
  sdk({
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
  })

const task = (id: string, type = 'local_bash') => ({
  task_id: id,
  task_type: type,
  description: `run ${id}`,
})

const SCENARIOS: Record<string, SDKMessage[]> = {
  // A level past the cap, with entries that carry no id: the shortfall is said, then repeated by
  // the `task_started` re-emission.
  truncatedLevel: [
    level([
      ...Array.from({ length: MAX_BACKGROUND_WORK + 2 }, (_unused, i) => task(`t${i}`)),
      { task_type: 'local_bash', description: 'no id' },
    ]),
    started('t0', 'toolu_t0'),
  ],
  // The level, then the binding, a monitor's progress, and the richer ending.
  boundThenNotified: [
    level([task('a', 'monitor'), task('b')]),
    started('a', 'toolu_a', 'monitor'),
    started('b', 'toolu_b'),
    progress('a', 'first line\nsecond line'),
    notification('a', 'completed', {
      tool_use_id: 'toolu_a',
      summary: 'Monitor "run a" ended\nsecond line',
      output_file: '/tmp/a.out',
    }),
    level([task('b')]),
  ],
  // The poorer ending first, then the richer one for the same task.
  updatedThenNotified: [
    level([task('a')]),
    started('a', 'toolu_a'),
    updated('a', { status: 'completed' }),
    notification('a', 'completed', { summary: 'done' }),
  ],
  // The richer ending first, then the poorer one.
  notifiedThenUpdated: [
    level([task('a')]),
    started('a', 'toolu_a'),
    notification('a', 'failed', { summary: 'it broke', output_file: '/tmp/a.out' }),
    updated('a', { status: 'failed' }),
  ],
  // Endings with no binding, no summary, an unfamiliar status and a task never in the set.
  unboundAndUnknown: [
    level([task('a'), task('c')]),
    notification('a', 'something_new'),
    updated('c', { status: 'killed' }),
    notification('never', 'completed', { summary: 'ignored' }),
    updated('never', { status: 'completed' }),
  ],
  // A command whose call the runtime saw, so the ending carries the run and its input.
  callThenEnding: [
    call('toolu_c', 'Bash', { command: 'sleep 30', run_in_background: true }),
    level([task('c')]),
    started('c', 'toolu_c'),
    updated('c', { status: 'completed' }),
  ],
  // Frames the provider can send that must give nothing.
  quiet: [
    level('nonsense'),
    progress('missing', 'x'),
    started('missing', 'toolu_x'),
    sdk({ type: 'system', subtype: 'task_progress', summary: 'no id' }),
  ],
}

/** A level of 200 rows is too long to read: keep its first and last row, and say how many there were. */
function shortened(event: RuntimeEvent): unknown {
  return event.type === 'background_work' && event.running && event.running.length > 10
    ? {
        ...event,
        running: [event.running[0], event.running.at(-1)],
        runningCount: event.running.length,
      }
    : event
}

export function runBackgroundScenarios(): Record<string, unknown[]> {
  return Object.fromEntries(
    Object.entries(SCENARIOS).map(([name, frames]) => {
      const state = new BackgroundTasks()
      return [
        name,
        frames.map((frame) =>
          normalizeMessage(frame, undefined, undefined, undefined, state)
            .filter((event) => event.type === 'background_work')
            .map(shortened),
        ),
      ]
    }),
  )
}
