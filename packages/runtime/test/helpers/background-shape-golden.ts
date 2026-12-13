/**
 * What each scenario in background-shape-scenarios.ts gave before the level and ending shapes were
 * built in one place: captured from the code at that time, then written out with these small
 * constructors so the repeated rows are said once.
 */

const bash = (id: string, more: Record<string, unknown> = {}) => ({
  id,
  run: { kind: 'command', input: `run ${id}` },
  ...more,
  kind: 'local_bash',
  description: `run ${id}`,
})
const monitor = (id: string, more: Record<string, unknown> = {}) => ({
  id,
  run: { kind: 'monitor', input: `run ${id}` },
  ...more,
  kind: 'monitor',
  description: `run ${id}`,
})
const level = (source: string, running: unknown[], more: Record<string, unknown> = {}) => [
  { type: 'background_work', running, ...more, source },
]
const ended = (source: string, ending: Record<string, unknown>) => [
  { type: 'background_work', ended: ending, source },
]
const bound = (tool: string) => ({ toolCallId: tool })
const first = bash('t0')
const last = bash('t199')
const A = bash('a')
const A_BOUND = bash('a', bound('toolu_a'))

export const GOLDEN: Record<string, unknown[]> = {
  truncatedLevel: [
    level('background_tasks_changed', [first, last], { dropped: 3, runningCount: 200 }),
    level('task_started', [bash('t0', bound('toolu_t0')), last], { dropped: 3, runningCount: 200 }),
  ],
  boundThenNotified: [
    level('background_tasks_changed', [monitor('a'), bash('b')]),
    level('task_started', [monitor('a', bound('toolu_a')), bash('b')]),
    level('task_started', [monitor('a', bound('toolu_a')), bash('b', bound('toolu_b'))]),
    [
      {
        type: 'background_work',
        progress: {
          id: 'a',
          toolCallId: 'toolu_a',
          run: { kind: 'monitor', progress: 'first line' },
        },
        source: 'task_progress',
      },
    ],
    ended('task_notification', {
      id: 'a',
      run: { kind: 'monitor', result: 'Monitor "run a" ended' },
      toolCallId: 'toolu_a',
      outcome: 'completed',
      summary: 'Monitor "run a" ended\nsecond line',
      outputFile: '/tmp/a.out',
    }),
    level('background_tasks_changed', [bash('b', bound('toolu_b'))]),
  ],
  updatedThenNotified: [
    level('background_tasks_changed', [A]),
    level('task_started', [A_BOUND]),
    ended('task_updated', {
      id: 'a',
      run: { kind: 'command', result: 'completed' },
      toolCallId: 'toolu_a',
      outcome: 'completed',
    }),
    ended('task_notification', {
      id: 'a',
      run: { result: 'done' },
      toolCallId: 'toolu_a',
      outcome: 'completed',
      summary: 'done',
    }),
  ],
  notifiedThenUpdated: [
    level('background_tasks_changed', [A]),
    level('task_started', [A_BOUND]),
    ended('task_notification', {
      id: 'a',
      run: { kind: 'command', result: 'it broke' },
      toolCallId: 'toolu_a',
      outcome: 'failed',
      summary: 'it broke',
      outputFile: '/tmp/a.out',
    }),
    ended('task_updated', { id: 'a', toolCallId: 'toolu_a', outcome: 'failed' }),
  ],
  unboundAndUnknown: [
    level('background_tasks_changed', [A, bash('c')]),
    ended('task_notification', { id: 'a', run: { kind: 'command' }, outcome: 'unknown' }),
    ended('task_updated', {
      id: 'c',
      run: { kind: 'command', result: 'stopped' },
      outcome: 'stopped',
    }),
    [],
    [],
  ],
  callThenEnding: [
    [],
    level('background_tasks_changed', [bash('c')]),
    level('task_started', [
      { ...bash('c', bound('toolu_c')), run: { kind: 'command', input: 'sleep 30' } },
    ]),
    ended('task_updated', {
      id: 'c',
      run: { kind: 'command', input: 'sleep 30', result: 'completed' },
      toolCallId: 'toolu_c',
      outcome: 'completed',
    }),
  ],
  quiet: [[], [], [], []],
}
