import type { TaskStallCause, TaskState } from './task-contracts'

/** Work state words for views and tools. */
export const WORK_STATE_WORD: Readonly<Record<TaskState, string>> = {
  waiting: 'not handed over yet',
  working: 'being worked on',
  'waiting-on-an-answer': 'waiting on an answer',
  'waiting-on-a-person': 'waiting on a person',
  'waiting-on-a-worker': 'waiting on a worker',
  'waiting-on-the-person-who-asked': 'replied',
  stalled: 'not being worked on',
  answered: 'answered',
  withdrawn: 'taken back',
  closed: 'closed',
  'waiting-on-the-person-who-wrote': 'waiting on you',
  'waiting-on-purpose': 'waiting on purpose',
}

export function workStateWord(state: TaskState, cause: TaskStallCause | null): string {
  if (state !== 'stalled') return WORK_STATE_WORD[state]
  if (cause === 'turn_ended') return 'no wait set'
  // Its agent may still be at it there, where this app no longer hears it.
  return cause === 'server_removed' ? 'cut off' : WORK_STATE_WORD.stalled
}
